import { getUserRoleNames } from '#/db/admin';
import { getCourseDetailsWithCache } from '#/db/course';
import { getCourseProgress } from '#/db/course-progress';
import { learnerPlanForCourse } from '#/db/course-roster-access';
import { getLessonInCourse, isSubscribedToCourse } from '#/db/lesson-access';
import { getCurrentLevel } from '#/db/user-levels';
import { FLAGSHIP_COURSE_SLUG } from '#/lib/flagship-course';
import {
  evaluateLessonLock,
  evaluateMaterialLock,
  type LessonLock,
  type MaterialLock,
} from '#/lib/lesson-gating';
import { gateProgress, toGateCourse } from '#/lib/lesson-gating-inputs';
import {
  filterCourseToLevel,
  isFlagshipLesson,
  isLessonArchivable,
  isLessonOpenAtLevel,
} from '#/lib/level-visibility';
import { videoPreviewSeconds } from '#/lib/video-preview';
import { viewsCourseAsAuthor } from '#/lib/viewing-as-author';
import type { UserLevel } from '#/types';

export * from '#/lib/lesson-gating-inputs';

export type LessonGateResult = {
  courseSlug: string;
  courseId: number;
  /**
   * "Viewing as author", despite the name: true for org `owner`/`admin`, and
   * also for a `subject-expert`/`course-manager` staffed on THIS course. Kept
   * as `isAdmin` because its one consumer renders `<AdminPreviewNote />`, and
   * an SME previewing their own course is exactly what that note describes.
   */
  isAdmin: boolean;
  subscribed: boolean;
  /**
   * The pilot's tier in this course, for copy that has to name it — or null
   * when their training team has not set one, in which case every lesson is
   * `outOfTier` and the copy must say "no level set", not name a tier.
   */
  level: UserLevel | null;
  /**
   * Null when the lesson is in the pilot's tier.
   *
   * Otherwise `readOnly` says whether they completed it before moving on:
   * out-of-tier content you've done is read-only, out-of-tier content you
   * haven't is not yours.
   */
  outOfTier: null | { readOnly: boolean };
  lessonLock: LessonLock;
  materialLock: MaterialLock;
  /**
   * Seconds of this lesson's video the learner may play, or null for all of
   * it: a paid lesson on a free seat plays only its opening
   * (`videoPreviewSeconds`). Never set for an author.
   */
  videoPreviewSeconds: number | null;
};

/**
 * Evaluate every gate for one user and one lesson IN ONE COURSE. Returns null
 * when the course does not exist, the lesson is not placed in it, or the
 * lesson is `is_available = false` — all the same thing on the learner path —
 * so callers can 404/403 without a second lookup.
 *
 * The course is taken from the caller, never inferred from the lesson: a
 * lesson can be placed in several courses, and the learner is always at
 * `/course/$courseSlug/…`, so the route knows which one. Inferring it (the
 * lowest course id, as this used to) would gate a learner in one course
 * against another's subscription and tier.
 *
 * Admins bypass both gates AND the subscription check: they author this
 * content and should not sit through their own videos to proofread it. The
 * `isAdmin` flag is returned rather than swallowed so the UI can say the
 * bypass applied — a silent bypass makes the feature untestable.
 *
 * Course staff bypass on the same terms, but only on the course they are
 * staffed on: `owner`/`admin` is org-wide authority, while `subject-expert`
 * and `course-manager` are grants over one course. A subject expert opening
 * someone else's course is an ordinary gated learner there — enrolment, tier
 * and prerequisites all enforced — which is what keeps "staff are also
 * students" true.
 */
export async function evaluateLessonGate({
  userId,
  lessonSlug,
  courseSlug,
}: {
  userId: string;
  lessonSlug: string;
  courseSlug: string;
}): Promise<LessonGateResult | null> {
  const lesson = await getLessonInCourse({ lessonSlug, courseSlug });
  if (!lesson) return null;

  // A WIP lesson is not servable to anyone on the learner path, admins
  // included. This cannot be left to the predicate: `getCourseDetails` strips
  // unavailable lessons, so `evaluateLessonLock` cannot locate them and
  // answers "open" by contract (see lesson-gating.ts) — which means every
  // gate passes and a subscriber who knows a draft slug gets its full
  // material, and /api/lesson/playback hands out its signed, directly-playable URL.
  // Admins are not exempted because the same stripped payload already makes
  // the lesson page render not-found for them; a servable material endpoint
  // behind a not-found page would just be an inconsistency.
  if (!lesson.isAvailable) return null;

  // Deliberately re-projected rather than spread, so `isAvailable` — consumed
  // entirely by the branch above — cannot ride along into LessonGateResult as
  // a field with no reader.
  const course = { courseSlug, courseId: lesson.courseId };

  const [roles, details, progress] = await Promise.all([
    getUserRoleNames(userId),
    getCourseDetailsWithCache(course.courseSlug),
    getCourseProgress({ userId, slug: course.courseSlug }),
  ]);

  // A gate that cannot be evaluated must never fail open. This is not the
  // "lesson doesn't exist" case (that already returned above) — the lesson
  // and course are known good, but the cached course payload didn't come
  // back, e.g. a Redis outage or a cache-population race. Serving locks as
  // "open" here would let a student through with unmet prerequisites, and
  // silently, since nothing would look broken. Throwing surfaces it as a 500
  // (see Task 5's route handler) so the failure is visible and retryable —
  // including for admins, since a missing payload means something is
  // genuinely wrong and a bypass would hide that.
  if (!details) {
    throw new Error(`Course payload unavailable for ${course.courseSlug}`);
  }

  // `hasAdminAccess` first, and only then the staff row: `owner`/`admin`
  // authority is org-wide, so an admin must not pay a `course_staff` query on
  // a path that runs for every gated request.
  // See `viewsCourseAsAuthor`: an owner/admin rostered on the course is gated
  // as a student.
  const viewingAsAuthor = await viewsCourseAsAuthor({
    userId,
    roles,
    courseId: course.courseId,
  });
  if (viewingAsAuthor) {
    // Admins author every tier, so no level applies to them. 'advanced' is
    // reported rather than a fourth value because the field exists for copy
    // that has to name a tier, and the bypass is already signalled by
    // `isAdmin` — a caller that cares reads that, not this.
    return {
      ...course,
      isAdmin: true,
      subscribed: true,
      level: 'advanced',
      outOfTier: null,
      lessonLock: { kind: 'open' },
      materialLock: { kind: 'open' },
      videoPreviewSeconds: null,
    };
  }

  // Concurrent, not sequential: one of this function's nine callers is the
  // video-progress beacon, which fires repeatedly through a playing lesson,
  // and these two queries share no data.
  const [subscribed, level, plan] = await Promise.all([
    isSubscribedToCourse(userId, course.courseId),
    getCurrentLevel(userId, course.courseId),
    // A student exploring the course without a seat takes it free.
    learnerPlanForCourse(userId, course.courseId),
  ]);

  // Fail closed on the REQUESTED lesson, against the unfiltered payload.
  //
  // This check must not be delegated to `filterCourseToLevel`: dropping the
  // lesson from the payload makes `evaluateLessonLock` fail to locate it, and
  // that function answers `{kind:'open'}` for unknown lessons by contract. So
  // filtering alone would answer "open" for exactly the lessons it is meant to
  // withhold.
  const target = details.modules
    .flatMap((mod) => mod.lessons)
    .find((lesson) => lesson.slug === lessonSlug);

  // The lesson resolved in `getLessonInCourse` and is available, so the
  // cached payload disagreeing about its existence means the payload is wrong
  // — the same class of problem as the missing-payload branch above, and
  // thrown for the same reason. Returning here instead would skip the level
  // check entirely and hand the decision to locks that answer `open` for a
  // lesson they cannot locate: the one line the whole fail-closed intent rests
  // on would be the line that fails open.
  if (!target) {
    throw new Error(
      `Lesson ${lessonSlug} missing from course payload for ${course.courseSlug}`,
    );
  }

  // A 3D Airmanship lesson closed to this pilot: locked outright, video and
  // all, the page saying "Contact ITPS if you want to get 3D certified."
  // (user, 2026-11-30). For a free seat at any level — not the 15-second
  // preview a free seat gets on a paid lesson of the course's own — and for
  // a pilot with no level, who once got a bare out-of-tier refusal. Before
  // the level checks. Every endpoint that requires `lessonLock` open
  // refuses it.
  if (
    (plan === 'free' || level === null) &&
    course.courseSlug !== FLAGSHIP_COURSE_SLUG &&
    isFlagshipLesson(target)
  ) {
    return {
      ...course,
      isAdmin: false,
      subscribed,
      level,
      outOfTier: null,
      lessonLock: { kind: 'plan-locked' },
      materialLock: { kind: 'plan-locked' },
      videoPreviewSeconds: null,
    };
  }

  // Open, not merely required: an optional lesson (another tier's) is the
  // pilot's to watch if they want (2026-11-27). It is not in `gateCourse`
  // below, so no lock ever applies to it.
  if (!isLessonOpenAtLevel(target, level)) {
    // Out-of-tier work you already finished stays readable; out-of-tier work
    // you never did is not yours. `done` is the sticky completion record (100%
    // of video, tabs and quiz), so it survives later content changes.
    //
    // Except where there is no "earlier level" for it to be the archive of:
    // a lesson tagged None (withdrawn) or untagged (at nobody's level) is
    // closed even to a pilot who completed it, and so is everything for a
    // pilot with no level — they see no gated lesson, archive included.
    const completed =
      level !== null &&
      isLessonArchivable(target) &&
      progress.lessons.some((row) => row.lessonId === target.id && row.done);
    return {
      ...course,
      isAdmin: false,
      subscribed,
      level,
      outOfTier: { readOnly: completed },
      lessonLock: { kind: 'open' },
      materialLock: { kind: 'open' },
      videoPreviewSeconds: videoPreviewSeconds(target, plan),
    };
  }

  // Filter first, then gate — so a lesson the pilot cannot see can never be
  // named as the prerequisite blocking one they can.
  const gateCourse = toGateCourse(filterCourseToLevel(details, level));
  const preview = videoPreviewSeconds(target, plan);
  // Deliberately the UNFILTERED payload: a hidden lesson the pilot completed
  // at an earlier tier still counts as done, so a visible lesson that
  // explicitly depends on it does not lock on work already done.
  const learnerProgress = gateProgress(details, progress);

  return {
    ...course,
    isAdmin: false,
    subscribed,
    level,
    outOfTier: null,
    lessonLock: evaluateLessonLock(gateCourse, lessonSlug, learnerProgress),
    // A free seat on a paid lesson: every tab is held back for the paid plan
    // (user, 2026-11-28), not merely until the video is watched — a preview
    // cannot be watched through. Every consumer that requires `open` (quiz
    // answers, section taps) refuses it as it would any lock.
    materialLock:
      preview === null
        ? evaluateMaterialLock(gateCourse, lessonSlug, learnerProgress)
        : { kind: 'plan-locked' },
    videoPreviewSeconds: preview,
  };
}

import { createFileRoute } from '@tanstack/react-router';
import { getCourseLessonMaterial } from '#/db/course-lesson-content';
import type { LessonMaterial } from '#/db/lesson';
import { getCourseLessonPoster } from '#/db/lesson-poster';
import { recordLessonVisit } from '#/db/lesson-visit';
import { auth } from '#/lib/auth';
import {
  type LessonMaterialResponse,
  lockedResponse,
  type PlanLockedTabs,
} from '#/lib/lesson-gating';
import { evaluateLessonGate } from '#/lib/lesson-gating.server';
import { partitionQuiz } from '#/lib/lesson-quiz';
import { settleProgress } from '#/lib/settle-progress.server';

/**
 * The exact union the four UI surfaces switch on. Every success body is
 * assigned to this type before serialising, so a drift between what the route
 * emits and what `lessonMaterialAtomFamily` claims to receive is a tsc error
 * rather than a runtime surprise in a component.
 */
type MaterialPayload = LessonMaterialResponse<NonNullable<LessonMaterial>>;

/**
 * Surface quiz questions the client will have to drop.
 *
 * The quiz UI filters unaskable questions (no correct option, fewer than two
 * options, duplicate ids) rather than showing a student a question that marks
 * them wrong and highlights nothing. Dropping quietly would hide an authoring
 * bug from everyone, so it is reported here — Sentry is initialised on the
 * server only (`instrument.server.mjs`), so a client-side capture would go
 * nowhere. Imported dynamically to keep the SDK out of any client chunk, and
 * never allowed to affect the response.
 */
function reportUnaskableQuizQuestions(
  lessonSlug: string,
  quiz: NonNullable<LessonMaterial>['quiz'],
): void {
  const { droppedIds } = partitionQuiz(quiz);
  if (droppedIds.length === 0) return;

  import('@sentry/tanstackstart-react')
    .then((Sentry) => {
      Sentry.captureMessage('Unaskable quiz questions dropped', {
        level: 'warning',
        extra: { lessonSlug, droppedIds },
      });
    })
    .catch(() => {
      console.warn(
        `Unaskable quiz questions on ${lessonSlug}: ${droppedIds.join(', ')}`,
      );
    });
}

/** Which tabs the material has, and nothing of what is in them. */
function lockedTabsOf(material: LessonMaterial): PlanLockedTabs | null {
  if (!material) return null;
  return {
    hasQuiz: (material.quiz?.length ?? 0) > 0,
    hasBodyText: Boolean(material.text),
    extraTab: material.extraTab,
  };
}

/**
 * The poster for a locked lesson, or null. Never fails the response: the lock
 * and its reason matter, the picture behind them does not.
 */
async function posterOrNull(
  lessonSlug: string,
  courseId: number,
): Promise<string | null> {
  try {
    return await getCourseLessonPoster(lessonSlug, courseId);
  } catch (error) {
    console.error(`Locked lesson poster failed (${lessonSlug}):`, error);
    return null;
  }
}

/**
 * A lesson's material for the learner, gated.
 *
 * Before this gate existed the route had no auth at all — any unauthenticated
 * request returned the full material for any slug. It now requires a session,
 * a subscription to the lesson's course, and satisfaction of the module,
 * lesson, and video gates.
 *
 * The gate is evaluated BEFORE the material row is read, so a locked lesson
 * never reveals whether material exists, and a locked response never touches
 * the content at all.
 */
export async function getLessonMaterialHandler(
  request: Request,
): Promise<Response> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return new Response('Unauthorized', { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const lessonSlug = params.get('lessonSlug');
  if (!lessonSlug) {
    return new Response('lessonSlug is required', { status: 400 });
  }
  // The course the learner is in, from the route they are on — see
  // playback.ts for why it cannot be inferred from the lesson.
  const courseSlug = params.get('courseSlug');
  if (!courseSlug) {
    return new Response('courseSlug is required', { status: 400 });
  }

  try {
    const gate = await evaluateLessonGate({
      userId: session.user.id,
      lessonSlug,
      courseSlug,
    });
    if (!gate) {
      return Response.json({ error: 'Lesson not found' }, { status: 404 });
    }
    if (!gate.subscribed) {
      return new Response('Forbidden', { status: 403 });
    }

    // Out of the pilot's tier. Handled before the prerequisite locks because
    // it is a different answer, not a stricter one: those locks read "open"
    // here by construction, since the gate filters the course to the pilot's
    // level before evaluating them.
    if (gate.outOfTier) {
      if (!gate.outOfTier.readOnly) {
        return Response.json(
          { error: 'out-of-tier', level: gate.level },
          { status: 403 },
        );
      }

      // Completed at an earlier tier. Serve it, but do NOT record a visit:
      // this is an archive view, not attendance, and a visit would move a
      // progress number for a lesson that no longer counts toward anything.
      const archived = await getCourseLessonMaterial(lessonSlug, gate.courseId);
      const readOnlyPayload: MaterialPayload = {
        locked: false,
        adminBypass: false,
        readOnly: true,
        material: archived,
      };
      return Response.json(readOnlyPayload);
    }

    const locked: MaterialPayload | null = lockedResponse(
      gate.lessonLock,
      gate.materialLock,
    );
    if (locked?.reason === 'plan' || locked?.reason === 'video') {
      // Which tabs the lesson has, and nothing of what is in them: the
      // learner sees the whole strip, each tab locked (a paid lesson on a
      // free seat, or a video not yet watched).
      const material = await getCourseLessonMaterial(lessonSlug, gate.courseId);
      const withTabs: MaterialPayload = {
        ...locked,
        tabs: lockedTabsOf(material),
      };
      return Response.json(withTabs);
    }
    if (locked?.reason === 'plan-lesson') {
      // A 3D Airmanship lesson held back: its video's poster with the lock
      // on it, and the tab strip below, every tab locked (user, 2026-11-30).
      const [material, poster] = await Promise.all([
        getCourseLessonMaterial(lessonSlug, gate.courseId),
        posterOrNull(lessonSlug, gate.courseId),
      ]);
      const withPoster: MaterialPayload = {
        ...locked,
        tabs: lockedTabsOf(material),
        poster,
      };
      return Response.json(withPoster);
    }
    if (locked) return Response.json(locked);

    // Record the visit HERE — past the gate, before the material lookup.
    //
    // Past the gate, because reaching this line is server-verified proof the
    // learner was let in and is being served content; a lock screen is a door
    // they bounced off. Before the lookup, because the lookup can come back
    // empty, and a published lesson with no video and no material would
    // otherwise never record a visit — leaving it stuck below 100% forever,
    // which is exactly the case the visit rule exists to score.
    //
    // Recorded on the admin-bypass path too. Admins bypass every gate, so
    // their progress numbers carry no meaning worth protecting with a branch.
    //
    // Swallowed on failure, never allowed to fail the response: the learner
    // came here for the material. A dropped write self-corrects, because this
    // request repeats on the next visit once the client cache expires — which
    // is why this lives here rather than on the fire-and-forget beacon, whose
    // failures are invisible and unretryable.
    try {
      await recordLessonVisit({ userId: session.user.id, lessonSlug });
    } catch (error) {
      console.error('Failed to record lesson visit:', error);
    }

    // A visit can be the last missing piece of a lesson (a video-less one), so
    // settle completions and promotion now. Awaited so the write is not cut
    // off by the response; the result is ignored — `promotion` is not part of
    // this payload. It never throws; the catch is belt and braces so the learner
    // always gets the material.
    try {
      await settleProgress({
        userId: session.user.id,
        courseSlug: gate.courseSlug,
      });
    } catch (error) {
      console.error('Failed to settle progress after lesson visit:', error);
    }

    // No material row is NOT an error. Plenty of lessons are video-only, and
    // this used to 404 — which the client turned into a page-level error that
    // hid the lesson's video along with the empty material panel. An unlocked
    // response with `material: null` says "you're in, there's nothing to read"
    // and leaves the player alone.
    const material = await getCourseLessonMaterial(lessonSlug, gate.courseId);
    if (material) reportUnaskableQuizQuestions(lessonSlug, material.quiz);

    const payload: MaterialPayload = {
      locked: false,
      adminBypass: gate.isAdmin,
      material,
    };
    return Response.json(payload);
  } catch (error) {
    // Deliberately a 500, never a lock: a gate that fails closed would tell a
    // student to rewatch a video they already finished, with no way out.
    console.error('Failed to evaluate lesson material gate:', error);
    return Response.json({ error: 'Failed to load material' }, { status: 500 });
  }
}

export const Route = createFileRoute('/api/lesson/material')({
  server: {
    handlers: {
      GET: ({ request }) => getLessonMaterialHandler(request),
    },
  },
});

import {
  and,
  asc,
  countDistinct,
  eq,
  getTableColumns,
  inArray,
  or,
} from 'drizzle-orm';
import { getUserRoleNames } from '#/db/admin';
import { getLastViewedLessonIdsByCourse } from '#/db/course-last-viewed-batch';
import { isPinnedSnapshot, isPinOf } from '#/db/course-lesson-content';
import { courseModuleIds } from '#/db/course-modules';
import {
  explorableCourseIds,
  getExplorableCourseSlugs,
  getRosteredCourseSlugs,
  getSeatPlansByCourse,
  rosteredCourseIds,
} from '#/db/course-roster-access';
import { getStaffCourseIds, getStaffCourseSlugs } from '#/db/course-staff';
import { lessonVisible } from '#/db/lesson-visible-sql';
import {
  flagshipDisciplineSql,
  progressComponentColumns,
  progressComponentGroupBy,
  toComponentFields,
} from '#/db/progress-components';
import { getCurrentLevelsByCourse } from '#/db/user-levels';
import { hasAdminAccess } from '#/lib/admin-schemas';
import { resolveCardResume } from '#/lib/course-card-resume';
import { watchedMilestones } from '#/lib/course-milestones';
import { aggregatePercentByCourse } from '#/lib/course-progress-agg';
import type { ResumeTarget } from '#/lib/course-resume';
import { shapeModuleLessons } from '#/lib/course-shaping';
import { isLessonVisibleAtLevel } from '#/lib/level-visibility';
import type { DBLesson, DBModule } from '@/db/schema';
import {
  courseLessonVersionsTable,
  courseModulesTable,
  coursesTable,
  lessonMaterialProgressTable,
  lessonsTable,
  lessonVersionsTable,
  moduleDependenciesTable,
  moduleLessonsTable,
  modulesTable,
  orgLessonsTable,
  orgsTable,
  videoProgressTable,
} from '@/db/schema';
import { cacheWithRedis } from '@/integrations/upstash/redis';
import type {
  CourseLessonDependencies,
  LessonLevel,
  SubscriptionType,
  UserLevel,
} from '@/types';
import { db } from '.';

// `version`, `versionNotes` and `contentUpdatedAt` are staff-only and never
// read for this payload, so they are omitted. `rank` is the PLACEMENT's (see the
// `lessonMap.set(...)` below): `lessons` has no rank column. It is declared
// here to satisfy `shapeModuleLessons`'s `ShapeableLesson` constraint.
type LessonDetails = Omit<
  DBLesson,
  'version' | 'versionNotes' | 'contentUpdatedAt'
> & {
  rank: string;
  dependsOn: CourseLessonDependencies;
  /**
   * Whether the course's version of the lesson has a video assigned, derived
   * from the same two columns the playback layer resolves from. This is the
   * field every consumer outside the playback layer should read — the gating
   * predicate
   * (`#/lib/lesson-gating.ts`) and the learner-facing `/api/course/details`
   * payload both key off this instead of `videoProvider`/`videoRef` directly,
   * so nothing downstream needs to know which video, only whether one exists.
   */
  hasVideo: boolean;
  /** Whether levels gate the lesson (`#/lib/level-visibility`): 3D Airmanship only. */
  levelGated: boolean;
  organizations: { id: number; name: string }[];
};
type ModuleDetails = DBModule & {
  /**
   * The placement's rank in THIS course (`course_modules.rank`), assigned in
   * `getCourseDetails` — not a module-row column. `DBModule` has no `rank`
   * since Task 7 dropped `modules.rank`; a module's position is per course.
   */
  rank: string;
  dependsOn: string[];
  lessons: LessonDetails[];
};

export async function getCourseDetails(slug: string) {
  // 1️⃣ Get course and its modules in a single query. Membership is the
  // placement table (`course_modules`), joined THROUGH rather than filtered
  // on `modules.course_id`: a module's own row says who owns it, only a
  // placement says which course shows it. Both LEFT, so a course with no
  // placements still resolves a course row rather than `null`. `rank` is the
  // placement's — the same module can sit at a different position in a
  // sibling course; the module row itself has no rank.
  const courseWithModules = await db
    .select({
      course: coursesTable,
      module: modulesTable,
      rank: courseModulesTable.rank,
    })
    .from(coursesTable)
    .leftJoin(
      courseModulesTable,
      eq(courseModulesTable.courseId, coursesTable.id),
    )
    .leftJoin(modulesTable, eq(modulesTable.id, courseModulesTable.moduleId))
    .where(eq(coursesTable.slug, slug));

  if (!courseWithModules || courseWithModules.length === 0) return null;

  const course = courseWithModules[0].course;

  // 2️⃣ Get all lessons + dependencies + module dependencies in one query
  // A placement's `module_id` is NOT NULL, so `module` and `rank` are null
  // together (the no-placements row) or present together; the guard narrows
  // both at once.
  const modules = courseWithModules
    .map(({ module, rank }) => ({ module, rank }))
    .filter(
      (row): row is { module: DBModule; rank: string } =>
        row.module !== null && row.rank !== null,
    );
  const moduleMapWithDependencies = new Map<number, ModuleDetails>();

  // Create moduleMap from modules array
  modules.forEach(({ module, rank }) => {
    moduleMapWithDependencies.set(module.id, {
      ...module,
      // Placement's rank — see the query comment above. This is what the
      // `modules` sort at the bottom orders by.
      rank,
      requiredSubscriptions: module.requiredSubscriptions as SubscriptionType[],
      dependsOn: [],
      lessons: [],
    });
  });

  // Driven from `lessons` INNER JOINed to `module_lessons`, scoped to this
  // course's modules via the one membership helper (`courseModuleIds`, a
  // subquery over `course_modules`) — this is the membership test itself,
  // not a stray WIP filter, so it is a real INNER join rather than the
  // LEFT-join-in-JOIN pattern used elsewhere in this file: a lesson with no
  // placement in this course must not appear at all. Empty modules do not
  // depend on this query to survive — `moduleMapWithDependencies` above is
  // seeded from every module of the course independent of whether any
  // lesson data comes back for it — so there is no "empty module vanishes"
  // risk here to guard against. `rank` and `dependsOn` come from the placement
  // (`module_lessons`), not the lesson row: a lesson can be third in one
  // course and eighth in another, and the old per-lesson dependency table
  // (one global list per lesson, dropped in Task 7) could never express
  // per-course prerequisites now that one lesson can be taught by several
  // courses — see `module_lessons`' own doc comment in schema.ts.
  //
  // One `module_lessons` row per (lesson, course) is an application-level
  // invariant enforced by `linkLesson` (src/db/placements.ts), not a DB
  // constraint — the unique index is per (module_id, lesson_id). Given that
  // invariant, the INNER JOIN below can add at most one row per lesson for
  // this course's module subquery, so `lessonData` cannot emit the same
  // lesson twice.
  //
  // Content comes from the snapshot this course is pinned to, never from the
  // lesson row, so the pin is an INNER join: a lesson without one (there
  // should be none) is not in the payload. A pin is per (course, lesson), so
  // it adds no rows either.
  //
  // `version`, `versionNotes` and `contentUpdatedAt` are staff-only: this
  // payload reaches learners, so they are never read here.
  const {
    version: _version,
    versionNotes: _versionNotes,
    contentUpdatedAt: _contentUpdatedAt,
    ...lessonColumns
  } = getTableColumns(lessonsTable);
  const lessonData = await db
    .select({
      lesson: {
        ...lessonColumns,
        name: lessonVersionsTable.name,
        videoProvider: lessonVersionsTable.videoProvider,
        videoRef: lessonVersionsTable.videoRef,
        otherVideoIds: lessonVersionsTable.otherVideoIds,
      },
      placement: moduleLessonsTable,
      isVisible: lessonVisible(course.id),
      levelGated: flagshipDisciplineSql(),
      moduleDep: moduleDependenciesTable,
      orgLesson: orgLessonsTable,
      org: orgsTable,
    })
    .from(lessonsTable)
    .innerJoin(
      moduleLessonsTable,
      eq(moduleLessonsTable.lessonId, lessonsTable.id),
    )
    .innerJoin(courseLessonVersionsTable, isPinOf(course.id))
    .innerJoin(lessonVersionsTable, isPinnedSnapshot())
    .leftJoin(
      moduleDependenciesTable,
      eq(moduleLessonsTable.moduleId, moduleDependenciesTable.moduleId),
    )
    .leftJoin(orgLessonsTable, eq(lessonsTable.id, orgLessonsTable.lessonId))
    .leftJoin(orgsTable, eq(orgLessonsTable.orgId, orgsTable.id))
    .where(inArray(moduleLessonsTable.moduleId, courseModuleIds(course.id)));

  // 3️⃣ Restructure the result

  const lessonMap = new Map<number, LessonDetails>();

  for (const row of lessonData) {
    const { lesson, placement, moduleDep, orgLesson, org } = row;
    const mod = moduleMapWithDependencies.get(placement.moduleId);

    // Before the hidden ones go: they carry their module's prerequisites too.
    if (moduleDep?.dependsOn && mod) {
      moduleDep.dependsOn.forEach((dep) => {
        if (!mod.dependsOn.includes(dep)) {
          mod.dependsOn.push(dep);
        }
      });
    }

    // Per placement, not per lesson: shown in the course's own module, it can
    // be hidden in one it borrows.
    if (!row.isVisible) continue;

    // group lessons
    if (!lessonMap.has(lesson.id)) {
      lessonMap.set(lesson.id, {
        ...lesson,
        isAvailable: true,
        // Placement's rank, not the lesson row's own — see the query
        // comment above. `moduleId` isn't carried onto this object at all
        // any more: `lessons.module_id` is gone (Task 7), and the placement
        // itself is looked up by `moduleId` where it's needed (see
        // `moduleMapWithDependencies.get(placement.moduleId)` below), so
        // there is no "which module" ambiguity left to paper over here.
        rank: placement.rank,
        requiredSubscriptions:
          lesson.requiredSubscriptions as SubscriptionType[],
        levels: lesson.levels as LessonLevel[],
        hasVideo: lesson.videoProvider !== null && lesson.videoRef !== null,
        levelGated: row.levelGated,
        otherVideoIds: lesson.otherVideoIds || [],
        dependsOn: [],
        organizations: [],
      });
    }
    if (placement.dependsOn.length > 0) {
      lessonMap.get(lesson.id)?.dependsOn.push(...placement.dependsOn);
    }

    // Add organization information if it exists
    if (orgLesson && org) {
      const lessonDetails = lessonMap.get(lesson.id);
      if (
        lessonDetails &&
        !lessonDetails.organizations.find((o) => o.id === org.id)
      ) {
        lessonDetails.organizations.push({
          id: org.id,
          name: org.name,
        });
      }
    }

    if (mod && !mod.lessons.find((l) => l.id === lesson.id)) {
      const lessonDetails = lessonMap.get(lesson.id);
      if (lessonDetails) {
        mod.lessons.push(lessonDetails);
      }
    }
  }

  // Drop WIP lessons and order by rank. Gating is enforced against the real
  // module_lessons.depends_on rows only — the synthetic "chain every lesson
  // in module ids 2..5" block that used to live here was demo scaffolding.
  shapeModuleLessons(moduleMapWithDependencies.values());

  return {
    ...course,
    modules: Array.from(moduleMapWithDependencies.values()).sort(
      (a, b) => Number(a.rank) - Number(b.rank),
    ),
  };
}

export type CourseDetails = Awaited<ReturnType<typeof getCourseDetails>>;

// Key prefix carries a version suffix — bump it (v2 -> v3 -> ...) every time
// this function's RETURN SHAPE changes, not just its data. A cached entry is
// raw `JSON.stringify` of whatever this function returned at write time, with
// no schema tag of its own, so a shape change is invisible to `redis.get`: it
// just hands back an object missing the new field(s). That is exactly what
// happened when `hasVideo` was added — for up to the 6h TTL, every warm entry
// would have deserialised WITHOUT `hasVideo`, and `isLessonSatisfied`'s
// `if (!lesson.hasVideo) return true` would have silently opened every
// prerequisite gate platform-wide (and simultaneously blanked every video,
// via compute-lesson-main-state's `if (!lesson.hasVideo)` no-video branch)
// until the cache aged out. Bumping the prefix here makes every pre-existing
// entry unreachable under the new key, so the very first read after deploy is
// a genuine cache miss that repopulates with the current shape — no manual
// Redis flush required, and it cannot be forgotten the way an operator step
// can.
/**
 * The cached payload's version. Bumped whenever the payload's SHAPE or the
 * QUESTION it answers changes — see the v2→v3 and v3→v4 notes above.
 *
 * v4 -> v5: a course's modules now come from `course_modules` rather than
 * `modules.course_id`. A v4 entry answers a different question and must be
 * orphaned rather than served for the rest of its 6h TTL.
 *
 * v5 -> v6: lesson names and videos now come from the snapshot the course is
 * pinned to, not from the working copy.
 *
 * v6 -> v7: lessons carry `levelGated`. A v6 entry has none, so every lesson
 * in it would stay gated by level.
 */
export const COURSE_DETAILS_CACHE_KEY = 'course-details-v7';

const redisCourseDetails = cacheWithRedis<
  string,
  Awaited<ReturnType<typeof getCourseDetails>>
  // v2 -> v3: `modules.sequential_lessons` added. Entries written before the
  // column existed deserialise without it, so `sequentialLessons` would read as
  // undefined — falsy — and every module's lesson chain would be silently off
  // for up to the 6h TTL, on a payload that looks otherwise complete.
  //
  // v3 -> v4: `lessons.levels` added. An entry written before this column
  // existed deserialises with `levels` absent, and a level-aware gate reading
  // `undefined` there is exactly the same failure mode as the `hasVideo` and
  // `sequentialLessons` bumps above — either it throws, or a defaulted `[]`
  // reads as "visible to everyone," silently defeating the whole feature for
  // up to the 6h TTL. Bumping the prefix orphans the old entries instead of
  // reading them back as this shape.
>(COURSE_DETAILS_CACHE_KEY, getCourseDetails);

/**
 * Course details, read through Redis everywhere except local dev.
 *
 * Admin saves evict the entry (`invalidateCourseDetailsCache`), but only in
 * the Redis the SAVING server talks to. Local dev uses its own Redis while
 * sharing the production database, so a save made on prod left localhost
 * serving the pre-save lock rules for the rest of the 6h TTL (2026-11-19:
 * a module switched to "Any order" still showed every lesson locked). Local
 * dev has no traffic worth caching for, so it reads straight from the
 * database and can never be stale.
 *
 * `process.env`, not `import.meta.env`: this runs in the SSR runner, which
 * throws on the latter.
 */
export const getCourseDetailsWithCache: typeof redisCourseDetails =
  Object.assign(
    (slug: string) =>
      process.env.NODE_ENV === 'development'
        ? getCourseDetails(slug)
        : redisCourseDetails(slug),
    { invalidate: redisCourseDetails.invalidate },
  );

export type MyCourseSummary = {
  id: number;
  name: string;
  slug: string;
  imageUrlAvif: string | null;
  imageUrlWebp: string | null;
  percent: number;
  /** Where a click on this course's card should land. See getMyCourses. */
  resume: ResumeTarget;
  /**
   * How the user takes the course, which decides its section on /app (user,
   * 2026-11-30): `paid` and `author` under "Your courses", `free` (a free
   * seat, or exploring without one) under "Explore courses".
   */
  access: 'paid' | 'free' | 'author';
};

/**
 * The courses a user is subscribed to, each with its overall progress
 * percent from one batched query rather than one round trip per course.
 *
 * courseModulesTable (the placement table — membership) is LEFT JOINed (not
 * INNER) so a subscribed course with zero placed modules still appears in
 * the result, at 0% — see ManyCourseProgressRow's doc comment for why that
 * placeholder row exists. modulesTable hangs off that join and is LEFT for
 * the same reason.
 */
export async function getMyCourses(userId: string): Promise<MyCourseSummary[]> {
  const rows = await db
    .select({
      courseId: coursesTable.id,
      name: coursesTable.name,
      slug: coursesTable.slug,
      imageUrlAvif: coursesTable.imageUrlAvif,
      imageUrlWebp: coursesTable.imageUrlWebp,
      moduleId: modulesTable.id,
      // Needed to drop out-of-tier lessons from the card's percentage. Not in
      // GROUP BY because `lessons.id` is, and Postgres treats every other
      // column of that table as functionally dependent on its primary key.
      levels: lessonsTable.levels,
      watchedHits: countDistinct(videoProgressTable.progress),
      ...progressComponentColumns(userId),
    })
    // The courses the user is on an offering of — the schedule decides, not
    // enrolment (user, 2026-11-27; `#/db/course-roster-access`).
    .from(coursesTable)
    // Membership is the placement table, joined through — see
    // getCourseDetails. LEFT, so a subscribed course with zero placements
    // still appears at 0%.
    .leftJoin(
      courseModulesTable,
      eq(courseModulesTable.courseId, coursesTable.id),
    )
    .leftJoin(modulesTable, eq(modulesTable.id, courseModulesTable.moduleId))
    // Two LEFT joins, both deliberate: a module with no placements at all
    // must still carry its module row through to `lessonsTable`'s join (so
    // module_lessons is LEFT, not INNER), and a placed-but-unavailable lesson
    // must still leave the module row standing (so the WIP filter sits
    // inside `lessonsTable`'s join condition, never the WHERE). Either one
    // becoming an inner join, or the WIP check moving to WHERE, would drop a
    // course whose lessons are all unavailable out of this result entirely —
    // its card would vanish from /app instead of reading 0%.
    .leftJoin(
      moduleLessonsTable,
      eq(moduleLessonsTable.moduleId, modulesTable.id),
    )
    .leftJoin(
      lessonsTable,
      and(
        eq(lessonsTable.id, moduleLessonsTable.lessonId),
        lessonVisible(coursesTable.id),
      ),
    )
    // This course's version of the lesson, which every component is read
    // from; also LEFT, so a lesson with no pin still leaves its module's row.
    .leftJoin(courseLessonVersionsTable, isPinOf(coursesTable.id))
    .leftJoin(lessonVersionsTable, isPinnedSnapshot())
    .leftJoin(
      videoProgressTable,
      and(
        eq(videoProgressTable.userId, userId),
        eq(videoProgressTable.lessonId, lessonsTable.id),
        inArray(videoProgressTable.progress, watchedMilestones),
      ),
    )
    // Carries both the 'page' visit row and the section-tap rows; see
    // getCourseProgress and progress-components.ts.
    .leftJoin(
      lessonMaterialProgressTable,
      and(
        eq(lessonMaterialProgressTable.userId, userId),
        eq(lessonMaterialProgressTable.lessonSlug, lessonsTable.slug),
      ),
    )
    // Rostered courses, and every course the user may explore as a free seat
    // (an active offering in their organization; user, 2026-11-30).
    .where(
      or(
        inArray(coursesTable.id, rosteredCourseIds(userId)),
        inArray(coursesTable.id, explorableCourseIds(userId)),
      ),
    )
    .groupBy(
      coursesTable.id,
      coursesTable.name,
      coursesTable.slug,
      coursesTable.imageUrlAvif,
      coursesTable.imageUrlWebp,
      modulesTable.id,
      courseModulesTable.rank,
      moduleLessonsTable.id,
      moduleLessonsTable.rank,
      lessonsTable.id,
      ...progressComponentGroupBy,
    )
    // courseId as an explicit tiebreak keeps each course's rows contiguous
    // in the result, which the first-seen-wins loop below relies on.
    .orderBy(
      asc(coursesTable.name),
      asc(coursesTable.id),
      asc(courseModulesTable.rank),
      asc(moduleLessonsTable.rank),
    );

  // Resolved up front because BOTH the percentage and the card's destination
  // depend on the pilot's tier: a ring computed over lessons they can never
  // open is permanently capped, and a destination chosen from them is a
  // redirect loop (see resolveResumeTargetForLevel).
  const [pointers, roles, levels] = await Promise.all([
    getLastViewedLessonIdsByCourse(userId),
    getUserRoleNames(userId),
    getCurrentLevelsByCourse(userId),
  ]);
  // `viewsCourseAsAuthor` for the whole grid in two queries: staff on the
  // course, or an owner/admin not rostered on it (an admin on a roster takes
  // the course as a student, 2026-11-27; an explored card is not rostered).
  const [staffCourseIds, seatPlans] = await Promise.all([
    getStaffCourseIds(userId),
    getSeatPlansByCourse(userId),
  ]);
  const isAdmin = hasAdminAccess(roles);
  const viewsAsAuthor = (courseId: number): boolean =>
    staffCourseIds.has(courseId) || (isAdmin && !seatPlans.has(courseId));
  // A course with no seat is being explored, and so taken free.
  const accessFor = (courseId: number): MyCourseSummary['access'] =>
    viewsAsAuthor(courseId) ? 'author' : (seatPlans.get(courseId) ?? 'free');
  // Null for an author: they wrote every tier, so none of them filters what
  // they see — the same short-circuit `evaluateLessonGate` makes. Also null
  // for a learner with no level row in the course, who under strict levels
  // sees no gated lesson — so every filter below keys the bypass on `viewsAsAuthor`,
  // never on a null level.
  const levelFor = (courseId: number): UserLevel | null =>
    viewsAsAuthor(courseId) ? null : (levels.get(courseId) ?? null);

  const percents = aggregatePercentByCourse(
    rows
      .filter((r) => {
        // Keep the moduleId/lessonId placeholder rows: they are what keeps a
        // course with no modules (or no visible lessons) in the map at 0%
        // rather than vanishing from it.
        if (r.lessonId === null) return true;
        if (viewsAsAuthor(r.courseId)) return true;
        return isLessonVisibleAtLevel(
          { levels: r.levels ?? [], levelGated: r.flagshipDiscipline },
          levelFor(r.courseId),
        );
      })
      .map((r) => ({
        courseId: r.courseId,
        moduleId: r.moduleId,
        lessonId: r.lessonId,
        watchedHits: Number(r.watchedHits),
        ...toComponentFields(r),
      })),
  );

  const courses = new Map<number, Omit<MyCourseSummary, 'resume'>>();
  for (const r of rows) {
    if (courses.has(r.courseId)) continue;
    courses.set(r.courseId, {
      id: r.courseId,
      name: r.name,
      slug: r.slug,
      imageUrlAvif: r.imageUrlAvif,
      imageUrlWebp: r.imageUrlWebp,
      percent: percents.get(r.courseId) ?? 0,
      access: accessFor(r.courseId),
    });
  }

  // Resolve each card's destination here so a click can go straight to the
  // lesson instead of bouncing through /course/$slug's redirect. Cost is one
  // extra batched query plus the already-cached course payloads — not a round
  // trip per course. All the real logic is in resolveCardResume, which is pure
  // and tested; this is just plumbing.
  return Promise.all(
    [...courses.values()].map(async (course): Promise<MyCourseSummary> => {
      // getCourseDetailsWithCache has no internal try/catch, so a Redis outage
      // throws here rather than resolving to null — without this .catch, that
      // throw would reject the surrounding Promise.all and 500 the whole /app
      // grid, a dependency on Redis /app never had before this resume lookup.
      // Caught and logged per-course instead, so one bad course degrades only
      // its own card.
      const details = await getCourseDetailsWithCache(course.slug).catch(
        (error) => {
          console.error(
            `Failed to load course details for resume resolution (slug: ${course.slug}):`,
            error,
          );
          return null;
        },
      );
      // A missing payload (Redis outage, caught above; or a genuine cache
      // miss with no course row) falls back to 'no-lessons', which keeps the
      // card clickable via the /course/$slug route. During a Redis outage
      // that route's own beforeLoad (getCourseResumeTarget) hits the same
      // missing payload and throws, so the learner does not land correctly
      // either way — the course page is broken during a Redis outage, and
      // this branch doesn't change that. The point of falling back here
      // rather than rejecting is narrower: it keeps /app itself rendering
      // and degrades only this card's destination, instead of one bad
      // course's Redis miss 500ing the whole grid via Promise.all.
      if (!details) {
        return { ...course, resume: { kind: 'none', reason: 'no-lessons' } };
      }

      return {
        ...course,
        resume: resolveCardResume({
          details,
          lessonHits: rows
            .filter((r) => r.courseId === course.id && r.lessonId != null)
            .map((r) => ({
              lessonId: r.lessonId as number,
              watchedHits: Number(r.watchedHits),
            })),
          // From the same row's `lesson_completions` subquery (`doneAt`, see
          // progress-components.ts) — no extra round trip for the grid.
          doneLessonIds: new Set(
            rows
              .filter(
                (r) =>
                  r.courseId === course.id &&
                  r.lessonId != null &&
                  r.doneAt != null,
              )
              .map((r) => r.lessonId as number),
          ),
          pointerLessonId: pointers.get(course.id) ?? null,
          level: levelFor(course.id),
          bypassLocks: viewsAsAuthor(course.id),
        }),
      };
    }),
  );
}

/**
 * The slugs this user may open, for the course route's enrollment guard:
 * everything they are subscribed to, PLUS every course they are staffed on.
 *
 * Separate from getMyCourses deliberately: the guard runs on the critical
 * path of every course navigation and needs one column, while getMyCourses
 * joins modules, lessons and video progress to compute a percentage the guard
 * then discards.
 *
 * The staff union is what makes spec §6 — "staff view as authors and bypass
 * all gates, but only where they hold authority" — true by construction rather
 * than by side effect. This guard sits IN FRONT of every one of the eight
 * bypass sites: on subscriptions alone, an admin revoking a professor's
 * enrolment (a plain `enrolment:delete`) redirected them off their own course
 * to `/app` with no explanation while `course_staff` still said they authored
 * it, and every bypass behind it became unreachable. It also removes the
 * reason `putCourseStaffHandler` used to auto-enrol everyone it appointed.
 *
 * Two indexed reads rather than one outer-joined scan of `courses`: each side
 * is keyed on `user_id` and the sets are tiny. The result is de-duplicated —
 * a professor is usually enrolled as well — and the caller tests membership,
 * so the appended staff slugs need no place in the name ordering.
 */
export async function getSubscribedCourseSlugs(
  userId: string,
): Promise<string[]> {
  const [rostered, explorable, staffed, roles] = await Promise.all([
    getRosteredCourseSlugs(userId),
    getExplorableCourseSlugs(userId),
    getStaffCourseSlugs(userId),
    getUserRoleNames(userId),
  ]);
  // An org owner/admin opens any course, as `/api/course/details` already
  // lets them: with the schedule deciding (2026-11-27) they are no longer
  // enrolled into courses to preview them, and /app lists only what they are
  // rostered on.
  if (hasAdminAccess(roles)) {
    const all = await db.select({ slug: coursesTable.slug }).from(coursesTable);
    return all.map((r) => r.slug);
  }
  // Explorable: an active offering in their organization, taken as a free
  // seat (user, 2026-11-30).
  return [...new Set([...rostered, ...explorable, ...staffed])];
}

/**
 * Whether a course row with this id exists.
 *
 * One boolean, not a row: the admin level route needs it only to answer 404
 * instead of letting `user_levels.course_id`'s foreign key raise and surface
 * as an uncaught 500. A validation failure should read as a validation
 * failure.
 */
export async function courseExists(courseId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: coursesTable.id })
    .from(coursesTable)
    .where(eq(coursesTable.id, courseId))
    .limit(1);
  return row !== undefined;
}

/**
 * Resolve a course slug to the identity onboarding needs: its id, and the
 * name every onboarding prompt is written around. Returns null for an unknown
 * slug so callers can answer 404 rather than throwing.
 *
 * Renamed from `getCourseIdBySlug` (which had no call sites yet) rather than
 * given a sibling query: the onboarding server glue needs both fields on
 * every request, and two round trips for one row read — or a function called
 * `…IdBySlug` that also returns a name — would both be worse than one honest
 * name. `slug` is uniquely indexed, so destructuring one row is safe.
 */
export async function getCourseIdentityBySlug(
  slug: string,
): Promise<{ id: number; name: string } | null> {
  const [row] = await db
    .select({ id: coursesTable.id, name: coursesTable.name })
    .from(coursesTable)
    .where(eq(coursesTable.slug, slug));
  return row ?? null;
}

/**
 * Set a course's debrief pass mark. Returns false when no such course.
 *
 * Evicts the learner-facing course-details entry inline rather than through
 * `invalidateCourseDetailsCache`: that module imports this one. Best-effort,
 * same as there: a Redis outage must not fail a successful write.
 */
export async function updateCoursePassMark(
  courseId: number,
  passMark: number,
): Promise<boolean> {
  const [updated] = await db
    .update(coursesTable)
    .set({ passMark, updatedAt: new Date() })
    .where(eq(coursesTable.id, courseId))
    .returning({ slug: coursesTable.slug });
  if (!updated) return false;
  try {
    await getCourseDetailsWithCache.invalidate(updated.slug);
  } catch (error) {
    console.error('Failed to invalidate course-details cache:', error);
  }
  return true;
}

/**
 * What the course home-page card is built from: the course's own name and
 * cover (its fallbacks) and the home page it points at. Null for no such
 * course.
 */
export async function getCourseCardSource(slug: string): Promise<{
  name: string;
  homePageUrl: string | null;
  coverImageUrl: string | null;
} | null> {
  const [row] = await db
    .select({
      name: coursesTable.name,
      homePageUrl: coursesTable.homePageUrl,
      coverImageUrl: coursesTable.imageUrlWebp,
    })
    .from(coursesTable)
    .where(eq(coursesTable.slug, slug))
    .limit(1);
  return row ?? null;
}

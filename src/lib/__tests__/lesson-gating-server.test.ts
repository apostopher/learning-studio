// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getCourseDetailsWithCache,
  getCourseProgress,
  getLessonInCourse,
  isSubscribedToCourse,
  getUserRoleNames,
  getCurrentLevel,
  isCourseStaff,
} = vi.hoisted(() => ({
  getCourseDetailsWithCache: vi.fn(),
  getCourseProgress: vi.fn(),
  getLessonInCourse: vi.fn(),
  isSubscribedToCourse: vi.fn(),
  getUserRoleNames: vi.fn(),
  getCurrentLevel: vi.fn(),
  isCourseStaff: vi.fn(),
}));

vi.mock('#/db/course', () => ({ getCourseDetailsWithCache }));
vi.mock('#/db/course-progress', () => ({ getCourseProgress }));
// The course-staff bypass runs for every non-admin, so the real (drizzle-
// backed) module would otherwise open a database connection here.
vi.mock('#/db/course-staff', () => ({ isCourseStaff }));
vi.mock('#/db/lesson-access', () => ({
  getLessonInCourse,
  isSubscribedToCourse,
}));
vi.mock('#/db/admin', () => ({ getUserRoleNames }));
vi.mock('#/db/user-levels', () => ({ getCurrentLevel }));
// Every seat paid: no lesson here is capped to a preview. Not on a roster:
// an admin here reads as the course's author.
vi.mock('#/db/course-roster-access', () => ({
  seatPlanForCourse: async () => 'paid',
  learnerPlanForCourse: async () => 'paid',
  isOnCourseRoster: async () => false,
  isOnCourseRosterBySlug: async () => false,
}));

import { evaluateLessonGate } from '#/lib/lesson-gating.server';

const details = {
  modules: [
    {
      id: 1,
      slug: 'm1',
      name: 'Module One',
      dependsOn: [],
      lessons: [
        {
          id: 10,
          slug: 'a',
          name: 'A',
          isAvailable: true,
          hasVideo: true,
          needsVideoWatch: true,
          levels: ['basic'],
          dependsOn: [],
        },
        {
          id: 11,
          slug: 'b',
          name: 'B',
          isAvailable: true,
          hasVideo: true,
          needsVideoWatch: true,
          levels: ['basic'],
          dependsOn: [{ lessonSlug: 'a', moduleSlug: 'm1' }],
        },
      ],
    },
  ],
};

/**
 * `done` defaults to `watched`: most cases here are about the material lock,
 * where the two coincide. The cases about done-vs-watched pass both.
 */
const progress = (
  watchedLessonIds: number[],
  doneLessonIds: number[] = watchedLessonIds,
  outstanding: Record<number, unknown[]> = {},
) => ({
  lessons: [10, 11].map((lessonId) => ({
    lessonId,
    moduleId: 1,
    percent: 0,
    watched: watchedLessonIds.includes(lessonId),
    done: doneLessonIds.includes(lessonId),
    outstanding: outstanding[lessonId] ?? [],
  })),
});

describe('evaluateLessonGate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getLessonInCourse.mockResolvedValue({
      courseId: 7,
      isAvailable: true,
    });
    getCourseDetailsWithCache.mockResolvedValue(details);
    getCourseProgress.mockResolvedValue(progress([]));
    isSubscribedToCourse.mockResolvedValue(true);
    getUserRoleNames.mockResolvedValue([]);
    getCurrentLevel.mockResolvedValue('basic');
    isCourseStaff.mockResolvedValue(false);
  });

  it('returns null for a lesson that does not exist', async () => {
    getLessonInCourse.mockResolvedValue(null);
    expect(
      await evaluateLessonGate({
        userId: 'u1',
        lessonSlug: 'nope',
        courseSlug: 'c1',
      }),
    ).toBeNull();
  });

  it('returns null for an is_available = false lesson, so the learner routes 404/403 it', async () => {
    // WIP means "not ready for students". The predicate can't help here: the
    // cached course payload no longer contains unavailable lessons at all, so
    // locate() misses them and every gate reads as OPEN. Without this branch a
    // subscriber who knows a draft slug gets its full material, and the
    // /api/lesson/video route serves its pre-signed download URL.
    getLessonInCourse.mockResolvedValue({
      courseId: 7,
      isAvailable: false,
    });
    expect(
      await evaluateLessonGate({
        userId: 'u1',
        lessonSlug: 'draft',
        courseSlug: 'c1',
      }),
    ).toBeNull();
  });

  it('returns null for an unavailable lesson even for an admin', async () => {
    // Consistent with the rest of the learner path: getCourseDetails strips
    // WIP lessons for admins too, so the lesson page already renders
    // not-found for them. The admin bypass covers gates, not existence.
    getUserRoleNames.mockResolvedValue(['admin']);
    getLessonInCourse.mockResolvedValue({
      courseId: 7,
      isAvailable: false,
    });
    expect(
      await evaluateLessonGate({
        userId: 'u1',
        lessonSlug: 'draft',
        courseSlug: 'c1',
      }),
    ).toBeNull();
  });

  it('locks a lesson whose prerequisite is not done, carrying what is left', async () => {
    getCourseProgress.mockResolvedValue(
      progress([], [], { 10: [{ kind: 'video' }, { kind: 'quiz' }] }),
    );
    const result = await evaluateLessonGate({
      userId: 'u1',
      lessonSlug: 'b',
      courseSlug: 'c1',
    });
    expect(result?.lessonLock).toEqual({
      kind: 'lesson-locked',
      lessonSlug: 'a',
      moduleSlug: 'm1',
      lessonName: 'A',
      outstanding: [{ kind: 'video' }, { kind: 'quiz' }],
    });
  });

  it('keeps the lesson locked when the prerequisite is watched but not done', async () => {
    getCourseProgress.mockResolvedValue(
      progress([10], [], { 10: [{ kind: 'section', section: 'proTips' }] }),
    );
    const result = await evaluateLessonGate({
      userId: 'u1',
      lessonSlug: 'b',
      courseSlug: 'c1',
    });
    expect(result?.lessonLock).toEqual({
      kind: 'lesson-locked',
      lessonSlug: 'a',
      moduleSlug: 'm1',
      lessonName: 'A',
      outstanding: [{ kind: 'section', section: 'proTips' }],
    });
  });

  it('unlocks the prerequisite lesson own material on watched, not done', async () => {
    getCourseProgress.mockResolvedValue(progress([10], []));
    const result = await evaluateLessonGate({
      userId: 'u1',
      lessonSlug: 'a',
      courseSlug: 'c1',
    });
    expect(result?.materialLock).toEqual({ kind: 'open' });
  });

  it('opens the lesson but locks material once the prerequisite is done', async () => {
    getCourseProgress.mockResolvedValue(progress([10]));
    const result = await evaluateLessonGate({
      userId: 'u1',
      lessonSlug: 'b',
      courseSlug: 'c1',
    });
    expect(result?.lessonLock).toEqual({ kind: 'open' });
    expect(result?.materialLock).toEqual({ kind: 'video-locked' });
  });

  it('opens everything once the lesson video is watched too', async () => {
    getCourseProgress.mockResolvedValue(progress([10, 11]));
    const result = await evaluateLessonGate({
      userId: 'u1',
      lessonSlug: 'b',
      courseSlug: 'c1',
    });
    expect(result?.lessonLock).toEqual({ kind: 'open' });
    expect(result?.materialLock).toEqual({ kind: 'open' });
  });

  it('forces both locks open for an admin', async () => {
    getUserRoleNames.mockResolvedValue(['admin']);
    const result = await evaluateLessonGate({
      userId: 'u1',
      lessonSlug: 'b',
      courseSlug: 'c1',
    });
    expect(result?.isAdmin).toBe(true);
    expect(result?.lessonLock).toEqual({ kind: 'open' });
    expect(result?.materialLock).toEqual({ kind: 'open' });
  });

  it('reports subscription separately from the gates', async () => {
    isSubscribedToCourse.mockResolvedValue(false);
    const result = await evaluateLessonGate({
      userId: 'u1',
      lessonSlug: 'b',
      courseSlug: 'c1',
    });
    expect(result?.subscribed).toBe(false);
  });

  it('rejects rather than failing open when the course payload is unavailable', async () => {
    // A Redis outage or cache-population race can return null from
    // getCourseDetailsWithCache even though the lesson/course are known
    // good. The gate must not fail open in that case (see decision on
    // "unevaluable gate returns 500, never a silent pass") — assert on the
    // rejection itself, not on some returned "safe" value, since the whole
    // point is that the caller cannot mistake this for success.
    getCourseDetailsWithCache.mockResolvedValue(null);
    await expect(
      evaluateLessonGate({
        userId: 'u1',
        lessonSlug: 'b',
        courseSlug: 'c1',
      }),
    ).rejects.toThrow(/c1/);
  });

  it('rejects for an admin too when the course payload is unavailable', async () => {
    // The admin bypass exists for gate/subscription checks, not for "the
    // data we need to evaluate anything is missing." An admin silently
    // sailing through here would hide a genuine outage.
    getUserRoleNames.mockResolvedValue(['admin']);
    getCourseDetailsWithCache.mockResolvedValue(null);
    await expect(
      evaluateLessonGate({
        userId: 'u1',
        lessonSlug: 'b',
        courseSlug: 'c1',
      }),
    ).rejects.toThrow(/c1/);
  });

  it('maps progress by lesson id, not by video id', async () => {
    // progress-summary keys by lessonId; the predicate keys by lesson slug.
    // Getting this mapping wrong silently unlocks or locks the wrong lesson.
    getCourseProgress.mockResolvedValue({
      lessons: [
        {
          lessonId: 10,
          moduleId: 1,
          percent: 100,
          watched: true,
          done: true,
          outstanding: [],
        },
      ],
    });
    const result = await evaluateLessonGate({
      userId: 'u1',
      lessonSlug: 'b',
      courseSlug: 'c1',
    });
    expect(result?.lessonLock).toEqual({ kind: 'open' });
  });
});

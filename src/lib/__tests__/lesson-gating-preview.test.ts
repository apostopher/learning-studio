// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  getCourseDetailsWithCache: vi.fn(),
  getCourseProgress: vi.fn(),
  getLessonInCourse: vi.fn(),
  isSubscribedToCourse: vi.fn(),
  getUserRoleNames: vi.fn(),
  getCurrentLevel: vi.fn(),
  isCourseStaff: vi.fn(),
  learnerPlanForCourse: vi.fn(),
}));

vi.mock('#/db/course', () => ({
  getCourseDetailsWithCache: m.getCourseDetailsWithCache,
}));
vi.mock('#/db/course-progress', () => ({
  getCourseProgress: m.getCourseProgress,
}));
vi.mock('#/db/course-staff', () => ({ isCourseStaff: m.isCourseStaff }));
vi.mock('#/db/lesson-access', () => ({
  getLessonInCourse: m.getLessonInCourse,
  isSubscribedToCourse: m.isSubscribedToCourse,
}));
vi.mock('#/db/admin', () => ({ getUserRoleNames: m.getUserRoleNames }));
vi.mock('#/db/user-levels', () => ({ getCurrentLevel: m.getCurrentLevel }));
vi.mock('#/db/course-roster-access', () => ({
  // The seat alone is not the plan: a student exploring the course with no
  // seat takes it free (user, 2026-11-30). The gate must ask the learner plan.
  seatPlanForCourse: async () => {
    throw new Error('the gate must read learnerPlanForCourse');
  },
  learnerPlanForCourse: m.learnerPlanForCourse,
  isOnCourseRoster: async () => true,
  isOnCourseRosterBySlug: async () => true,
}));

import { evaluateLessonGate } from '#/lib/lesson-gating.server';

const lesson = (slug: string, id: number, requiredSubscriptions: string[]) => ({
  id,
  slug,
  name: slug,
  isAvailable: true,
  hasVideo: true,
  needsVideoWatch: true,
  levels: [],
  levelGated: false,
  requiredSubscriptions,
  dependsOn: [],
});

const details = {
  modules: [
    {
      id: 1,
      slug: 'm1',
      name: 'Module One',
      dependsOn: [],
      lessons: [
        lesson('paid', 10, ['associate', 'candidate', 'rpoc']),
        lesson('free', 11, []),
      ],
    },
    {
      id: 2,
      slug: 'three-d',
      name: '3D Airmanship',
      dependsOn: [],
      lessons: [
        {
          ...lesson('pitch', 20, ['associate', 'candidate', 'rpoc']),
          levelGated: true,
          levels: ['basic'],
        },
        { ...lesson('free-3d', 21, []), levelGated: true, levels: ['basic'] },
      ],
    },
  ],
};

const gate = (lessonSlug: string) =>
  evaluateLessonGate({ userId: 'u1', lessonSlug, courseSlug: 'c1' });

beforeEach(() => {
  vi.clearAllMocks();
  m.getLessonInCourse.mockResolvedValue({ courseId: 7, isAvailable: true });
  m.getCourseDetailsWithCache.mockResolvedValue(details);
  // Nothing watched: a "watch first" lock would apply to every lesson.
  m.getCourseProgress.mockResolvedValue({ lessons: [] });
  m.isSubscribedToCourse.mockResolvedValue(true);
  m.getUserRoleNames.mockResolvedValue([]);
  m.getCurrentLevel.mockResolvedValue('basic');
  m.isCourseStaff.mockResolvedValue(false);
  m.learnerPlanForCourse.mockResolvedValue('free');
});

describe('a free seat on a paid lesson', () => {
  it('caps the video at 15 seconds, asking about this user on this course', async () => {
    const result = await gate('paid');
    expect(result?.videoPreviewSeconds).toBe(15);
    expect(m.learnerPlanForCourse).toHaveBeenCalledWith('u1', 7);
  });

  it('holds the material back for the paid plan, not until a watch', async () => {
    const result = await gate('paid');
    expect(result?.materialLock).toEqual({ kind: 'plan-locked' });
    // The lesson itself still opens: its 15-second preview plays.
    expect(result?.lessonLock).toEqual({ kind: 'open' });
  });

  it('holds it back even once the video was watched (on an earlier paid seat)', async () => {
    m.getCourseProgress.mockResolvedValue({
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
    const result = await gate('paid');
    expect(result?.materialLock).toEqual({ kind: 'plan-locked' });
  });
});

describe('a free seat on a 3D Airmanship lesson', () => {
  it('is locked outright: no preview, no material', async () => {
    const result = await gate('pitch');
    expect(result?.lessonLock).toEqual({ kind: 'plan-locked' });
    expect(result?.materialLock).toEqual({ kind: 'plan-locked' });
    expect(result?.videoPreviewSeconds).toBeNull();
  });

  it('even when the lesson itself is not a paid one', async () => {
    const result = await gate('free-3d');
    expect(result?.lessonLock).toEqual({ kind: 'plan-locked' });
  });

  it('even for a pilot with no level', async () => {
    m.getCurrentLevel.mockResolvedValue(null);
    const result = await gate('pitch');
    expect(result?.lessonLock).toEqual({ kind: 'plan-locked' });
    expect(result?.outOfTier).toBeNull();
  });

  it('opens as usual for a paid seat', async () => {
    m.learnerPlanForCourse.mockResolvedValue('paid');
    const result = await gate('pitch');
    expect(result?.lessonLock).toEqual({ kind: 'open' });
  });
});

describe('no cap', () => {
  it('on a free lesson, even on a free seat', async () => {
    const result = await gate('free');
    expect(result?.videoPreviewSeconds).toBeNull();
    // And the ordinary watch-first lock still holds.
    expect(result?.materialLock).toEqual({ kind: 'video-locked' });
  });

  it('on a paid seat', async () => {
    m.learnerPlanForCourse.mockResolvedValue('paid');
    const result = await gate('paid');
    expect(result?.videoPreviewSeconds).toBeNull();
    expect(result?.materialLock).toEqual({ kind: 'video-locked' });
  });

  it('for the course’s author', async () => {
    m.isCourseStaff.mockResolvedValue(true);
    const result = await gate('paid');
    expect(result?.isAdmin).toBe(true);
    expect(result?.videoPreviewSeconds).toBeNull();
  });
});

describe('the material response for a plan-locked lesson', () => {
  it('says the whole lesson is held back, not just its tabs', async () => {
    const { lockedResponse } = await import('#/lib/lesson-gating');
    const result = await gate('pitch');
    if (!result) throw new Error('expected a gate');
    expect(lockedResponse(result.lessonLock, result.materialLock)).toEqual({
      locked: true,
      reason: 'plan-lesson',
      tabs: null,
      poster: null,
    });
  });
});

describe('a student exploring the course with no seat', () => {
  it('takes it as a free seat: a paid lesson plays 15 seconds, its tabs locked', async () => {
    // `learnerPlanForCourse` answers free for an explorable course with no seat.
    m.learnerPlanForCourse.mockResolvedValue('free');
    const result = await gate('paid');
    expect(m.learnerPlanForCourse).toHaveBeenCalledWith('u1', 7);
    expect(result?.videoPreviewSeconds).toBe(15);
    expect(result?.materialLock).toEqual({ kind: 'plan-locked' });
  });

  it('is held out of 3D Airmanship like a free seat', async () => {
    m.learnerPlanForCourse.mockResolvedValue('free');
    const result = await gate('pitch');
    expect(result?.lessonLock).toEqual({ kind: 'plan-locked' });
  });
});

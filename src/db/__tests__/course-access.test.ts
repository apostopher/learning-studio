// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  isOnCourseRoster: vi.fn(),
  isOnCourseRosterBySlug: vi.fn(),
  isExplorableCourse: vi.fn(),
  isExplorableCourseBySlug: vi.fn(),
}));

// Never the real client: under vitest DATABASE_URL may name production.
vi.mock('#/db', () => ({ db: null }));
vi.mock('#/db/course-roster-access', () => m);

import {
  getCourseAccess,
  getCourseAccessBySlug,
  isSubscribedToCourse,
} from '#/db/lesson-access';

beforeEach(() => {
  vi.clearAllMocks();
  m.isOnCourseRoster.mockResolvedValue(false);
  m.isOnCourseRosterBySlug.mockResolvedValue(false);
  m.isExplorableCourse.mockResolvedValue(false);
  m.isExplorableCourseBySlug.mockResolvedValue(false);
});

describe('getCourseAccess', () => {
  it('lets a rostered student in, without asking about exploring', async () => {
    m.isOnCourseRoster.mockResolvedValue(true);
    expect(await getCourseAccess('u1', 7)).toEqual({
      rostered: true,
      subscribed: true,
    });
    expect(m.isExplorableCourse).not.toHaveBeenCalled();
  });

  it('lets a student explore a course with no seat, and says they are not rostered', async () => {
    // Not rostered is what keeps an admin its author (`viewsCourseAsAuthor`).
    m.isExplorableCourse.mockResolvedValue(true);
    expect(await getCourseAccess('u1', 7)).toEqual({
      rostered: false,
      subscribed: true,
    });
    expect(m.isExplorableCourse).toHaveBeenCalledWith('u1', 7);
  });

  it('keeps out someone neither rostered nor able to explore', async () => {
    expect(await getCourseAccess('u1', 7)).toEqual({
      rostered: false,
      subscribed: false,
    });
    expect(await isSubscribedToCourse('u1', 7)).toBe(false);
  });

  it('answers the same by slug', async () => {
    m.isExplorableCourseBySlug.mockResolvedValue(true);
    expect(await getCourseAccessBySlug('u1', 'itps')).toEqual({
      rostered: false,
      subscribed: true,
    });
    expect(m.isExplorableCourseBySlug).toHaveBeenCalledWith('u1', 'itps');
  });
});

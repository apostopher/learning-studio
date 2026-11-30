// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  getUserRoleNames: vi.fn(),
  getCourseDetailsWithCache: vi.fn(),
  getCourseIdentityBySlug: vi.fn(),
  getCourseProgress: vi.fn(),
  isSubscribedToCourse: vi.fn(),
  getLibraryForCourse: vi.fn(),
  getCurrentLevel: vi.fn(),
  isCourseStaff: vi.fn(),
}));

vi.mock('#/db/admin', () => ({ getUserRoleNames: m.getUserRoleNames }));
vi.mock('#/db/course', () => ({
  getCourseDetailsWithCache: m.getCourseDetailsWithCache,
  getCourseIdentityBySlug: m.getCourseIdentityBySlug,
}));
vi.mock('#/db/course-progress', () => ({
  getCourseProgress: m.getCourseProgress,
}));
vi.mock('#/db/lesson-access', () => ({
  isSubscribedToCourse: m.isSubscribedToCourse,
  // Rostered whenever subscribed, unless a test says otherwise: an explorer
  // (subscribed, not rostered) is set up by mocking this directly.
  getCourseAccess: vi.fn(async (userId: string, courseId: number) => {
    const subscribed = await m.isSubscribedToCourse(userId, courseId);
    return { rostered: subscribed, subscribed };
  }),
}));
vi.mock('#/db/library', () => ({
  getLibraryForCourse: m.getLibraryForCourse,
}));
// The course-staff bypass runs for every non-admin, so the real (drizzle-
// backed) module would otherwise open a database connection here.
vi.mock('#/db/course-staff', () => ({ isCourseStaff: m.isCourseStaff }));
vi.mock('#/db/user-levels', () => ({ getCurrentLevel: m.getCurrentLevel }));

import { getLibraryForUser } from '#/lib/library.server';

/**
 * `basic-only` has NO video, which is what makes this the leaky case rather
 * than an edge one: `isLessonSatisfied` returns true for any lesson without a
 * video, so its file was `{kind:'open'}` — listed AND downloadable — for a
 * pilot whom `/api/lesson/material` would 403 for the very same lesson.
 */
const details = {
  modules: [
    {
      id: 1,
      slug: 'm1',
      name: 'Module One',
      dependsOn: [],
      sequentialLessons: false,
      lessons: [
        {
          id: 10,
          slug: 'basic-only',
          name: 'Basic Only',
          isAvailable: true,
          hasVideo: false,
          needsVideoWatch: true,
          levels: ['basic'],
          dependsOn: [],
        },
        {
          id: 11,
          slug: 'inter-only',
          name: 'Inter Only',
          isAvailable: true,
          hasVideo: false,
          needsVideoWatch: true,
          levels: ['intermediate'],
          dependsOn: [],
        },
      ],
    },
  ],
};

const library = {
  files: [
    { id: 1, name: 'Basic Handout', size: 10, type: 'application/pdf' },
    { id: 2, name: 'Inter Handout', size: 10, type: 'application/pdf' },
  ],
  assignments: [
    { fileId: 1, moduleSlug: null, lessonSlug: 'basic-only' },
    { fileId: 2, moduleSlug: null, lessonSlug: 'inter-only' },
  ],
};

const names = (result: Awaited<ReturnType<typeof getLibraryForUser>>) =>
  result?.files.map((f) => f.name) ?? null;

beforeEach(() => {
  vi.clearAllMocks();
  m.getCourseIdentityBySlug.mockResolvedValue({ id: 7, name: 'RT Course' });
  m.getUserRoleNames.mockResolvedValue([]);
  m.isSubscribedToCourse.mockResolvedValue(true);
  m.getCourseDetailsWithCache.mockResolvedValue(details);
  m.getCourseProgress.mockResolvedValue({ lessons: [] });
  m.getLibraryForCourse.mockResolvedValue(library);
  m.getCurrentLevel.mockResolvedValue('basic');
  m.isCourseStaff.mockResolvedValue(false);
});

describe('getLibraryForUser level visibility', () => {
  it('serves the files of another tier’s lesson: it is optional, theirs to open', async () => {
    // 2026-11-27: a pilot with a level may open every 3D lesson released at
    // any tier; only their own tier's are required.
    m.getCurrentLevel.mockResolvedValue('intermediate');

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual(['Basic Handout', 'Inter Handout']);
  });

  it('withholds a file attached to a lesson tagged None (withdrawn)', async () => {
    m.getCurrentLevel.mockResolvedValue('intermediate');
    m.getCourseDetailsWithCache.mockResolvedValue({
      modules: [
        {
          ...details.modules[0],
          lessons: [
            { ...details.modules[0].lessons[0], levels: ['none'] },
            details.modules[0].lessons[1],
          ],
        },
      ],
    });

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    // Not merely locked — absent. `resolveAssignment` returns null for a
    // lesson missing from the index, so filtering fails CLOSED here.
    expect(names(result)).toEqual(['Inter Handout']);
  });

  it('serves a module-scoped file when the module holds only other tiers’ lessons', async () => {
    m.getCurrentLevel.mockResolvedValue('advanced');
    m.getLibraryForCourse.mockResolvedValue({
      files: [
        { id: 3, name: 'Module Pack', size: 10, type: 'application/pdf' },
      ],
      assignments: [{ fileId: 3, moduleSlug: 'm1', lessonSlug: null }],
    });

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual(['Module Pack']);
  });

  it('serves a pilot with no level the files of lessons outside 3D Airmanship', async () => {
    m.getCurrentLevel.mockResolvedValue(null);
    const [mod] = details.modules;
    m.getCourseDetailsWithCache.mockResolvedValue({
      modules: [
        {
          ...mod,
          lessons: [
            mod.lessons[0],
            { ...mod.lessons[1], levels: [], levelGated: false },
          ],
        },
      ],
    });

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual(['Inter Handout']);
  });

  it('withholds every file from a pilot with no level', async () => {
    m.getCurrentLevel.mockResolvedValue(null);
    m.getLibraryForCourse.mockResolvedValue({
      files: [
        ...library.files,
        { id: 3, name: 'Module Pack', size: 10, type: 'application/pdf' },
      ],
      assignments: [
        ...library.assignments,
        { fileId: 3, moduleSlug: 'm1', lessonSlug: null },
      ],
    });

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual([]);
  });

  it('withholds a file attached to an untagged lesson at every level', async () => {
    m.getCourseDetailsWithCache.mockResolvedValue({
      modules: [
        {
          ...details.modules[0],
          lessons: [{ ...details.modules[0].lessons[0], levels: [] }],
        },
      ],
    });

    for (const level of ['basic', 'intermediate', 'advanced'] as const) {
      m.getCurrentLevel.mockResolvedValue(level);
      const result = await getLibraryForUser({
        userId: 'u1',
        courseSlug: 'rt',
      });
      expect(names(result)).toEqual([]);
    }
  });

  it('does not filter for an admin, and does not look up a level for one', async () => {
    m.getUserRoleNames.mockResolvedValue(['admin']);
    // Not on the course's roster: an admin there reads as its author.
    m.isSubscribedToCourse.mockResolvedValue(false);

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual(['Basic Handout', 'Inter Handout']);
    expect(m.getCurrentLevel).not.toHaveBeenCalled();
  });

  it('serves an author the files on untagged and None lessons', async () => {
    m.getUserRoleNames.mockResolvedValue(['admin']);
    // Not on the course's roster: an admin there reads as its author.
    m.isSubscribedToCourse.mockResolvedValue(false);
    m.getCourseDetailsWithCache.mockResolvedValue({
      modules: [
        {
          ...details.modules[0],
          lessons: [
            { ...details.modules[0].lessons[0], levels: [] },
            { ...details.modules[0].lessons[1], levels: ['none'] },
          ],
        },
      ],
    });

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual(['Basic Handout', 'Inter Handout']);
  });

  it('treats an admin on the course roster as a learner: no level, no 3D files', async () => {
    m.getUserRoleNames.mockResolvedValue(['owner']);
    m.isSubscribedToCourse.mockResolvedValue(true);
    m.getCurrentLevel.mockResolvedValue(null);

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual([]);
  });

  it('does not filter for a subject expert on their own course', async () => {
    m.getUserRoleNames.mockResolvedValue([]);
    m.isCourseStaff.mockResolvedValue(true);

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual(['Basic Handout', 'Inter Handout']);
    expect(result?.adminBypass).toBe(true);
    // Asked about THIS course — a grant on another one must not reach here.
    expect(m.isCourseStaff).toHaveBeenCalledWith('u1', 7);
    expect(m.getCurrentLevel).not.toHaveBeenCalled();
  });

  it('filters a subject expert normally on a course they do not staff', async () => {
    // Staff on course 99, reading course 7: an ordinary learner here, with no
    // level, so the 3D handouts are withheld exactly as for anyone else.
    m.getUserRoleNames.mockResolvedValue([]);
    m.isCourseStaff.mockImplementation(
      async (_userId: string, courseId: number) => courseId === 99,
    );
    m.getCurrentLevel.mockResolvedValue(null);

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual([]);
    expect(result?.adminBypass).toBe(false);
  });

  it('refuses the library to a non-staff learner who is not enrolled', async () => {
    m.getUserRoleNames.mockResolvedValue([]);
    m.isSubscribedToCourse.mockResolvedValue(false);
    m.isCourseStaff.mockResolvedValue(false);

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(result).toEqual({ adminBypass: false, files: [] });
    expect(m.getLibraryForCourse).not.toHaveBeenCalled();
  });

  it('lets a subject expert read their own course without enrolling', async () => {
    m.getUserRoleNames.mockResolvedValue([]);
    m.isSubscribedToCourse.mockResolvedValue(false);
    m.isCourseStaff.mockResolvedValue(true);

    const result = await getLibraryForUser({ userId: 'u1', courseSlug: 'rt' });

    expect(names(result)).toEqual(['Basic Handout', 'Inter Handout']);
  });

  it('does not query staff for an admin — they bypass on role alone', async () => {
    m.getUserRoleNames.mockResolvedValue(['admin']);
    // Not on the course's roster: an admin there reads as its author.
    m.isSubscribedToCourse.mockResolvedValue(false);

    await getLibraryForUser({ userId: 'a1', courseSlug: 'rt' });

    expect(m.isCourseStaff).not.toHaveBeenCalled();
  });
});

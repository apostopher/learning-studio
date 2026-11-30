// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getPinnedSnapshot, buildLessonPosters, resolveCourseProvider } =
  vi.hoisted(() => ({
    getPinnedSnapshot: vi.fn(),
    buildLessonPosters: vi.fn(),
    resolveCourseProvider: vi.fn(),
  }));

vi.mock('#/db/course-lesson-content', () => ({ getPinnedSnapshot }));
vi.mock('#/db/admin', () => ({ resolveCourseProvider }));
vi.mock('#/lib/video-providers/posters.server', () => ({ buildLessonPosters }));

import { getCourseLessonPoster } from '../lesson-poster';

describe('getCourseLessonPoster', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getPinnedSnapshot.mockResolvedValue({
      lessonId: 42,
      videoProvider: 'synthesia',
      videoRef: 'ref-1',
    });
    buildLessonPosters.mockResolvedValue({ 42: 'https://img.example/p.jpg' });
    resolveCourseProvider.mockResolvedValue({ apiKey: 'k' });
  });

  it("asks for the pinned version's video, through this course's credentials, at page size", async () => {
    expect(await getCourseLessonPoster('pitch', 7)).toBe(
      'https://img.example/p.jpg',
    );
    expect(getPinnedSnapshot.mock.calls).toEqual([['pitch', 7]]);
    const args = buildLessonPosters.mock.calls[0]?.[0];
    expect(args).toMatchObject({
      courseId: 7,
      lessons: [{ id: 42, provider: 'synthesia', ref: 'ref-1' }],
      width: '1280',
    });
    await args.loadCredentials('synthesia');
    expect(resolveCourseProvider.mock.calls).toEqual([[7, 'synthesia']]);
  });

  it('is null for a lesson with no video, without asking a provider', async () => {
    getPinnedSnapshot.mockResolvedValue({
      lessonId: 42,
      videoProvider: null,
      videoRef: null,
    });
    expect(await getCourseLessonPoster('pitch', 7)).toBeNull();
    expect(buildLessonPosters).not.toHaveBeenCalled();
  });

  it('is null when the provider gives no poster', async () => {
    buildLessonPosters.mockResolvedValue({});
    expect(await getCourseLessonPoster('pitch', 7)).toBeNull();
  });
});

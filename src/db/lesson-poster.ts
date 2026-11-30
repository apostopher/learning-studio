import { resolveCourseProvider } from '#/db/admin';
import { getPinnedSnapshot } from '#/db/course-lesson-content';
import { buildLessonPosters } from '#/lib/video-providers/posters.server';
import type { ProviderId } from '#/lib/video-providers/types';

/** Wide enough for the lesson page's player at 2x on a laptop. */
const LESSON_POSTER_WIDTH = '1280';

/**
 * The poster frame of a lesson's video as one course teaches it (the pinned
 * version, signed with that course's credentials), sized for the lesson
 * page. Null when the version has no video or the provider gives no poster.
 *
 * Only the still: drawn behind a locked lesson's message (user, 2026-11-30),
 * so the learner sees what the lesson is without any of it playing.
 */
export async function getCourseLessonPoster(
  lessonSlug: string,
  courseId: number,
): Promise<string | null> {
  const snapshot = await getPinnedSnapshot(lessonSlug, courseId);
  if (!snapshot?.videoProvider || !snapshot.videoRef) return null;
  const posters = await buildLessonPosters({
    courseId,
    lessons: [
      {
        id: snapshot.lessonId,
        provider: snapshot.videoProvider as ProviderId,
        ref: snapshot.videoRef,
      },
    ],
    loadCredentials: (provider) => resolveCourseProvider(courseId, provider),
    width: LESSON_POSTER_WIDTH,
  });
  return posters[snapshot.lessonId] ?? null;
}

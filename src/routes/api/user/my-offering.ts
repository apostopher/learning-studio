import { createFileRoute } from '@tanstack/react-router';
import { format } from 'date-fns';
import { getCourseCardSource } from '#/db/course';
import {
  getMyOfferingWindows,
  learnerPlanForCourseSlug,
} from '#/db/course-roster-access';
import { auth } from '#/lib/auth';
import { httpUrlOrNull, withUtmSource } from '#/lib/course-card';
import { pickViewerOffering } from '#/lib/viewer-offering';

/**
 * The signed-in user's offering of one course (`?slug=`), for the course
 * header's month and year (user, 2026-11-27: a course runs several times a
 * year). `{ startsOn: null }` when they are on none of its offerings — staff
 * previewing, say — and for a slug that names no course, so the answer says
 * nothing about which courses exist.
 *
 * Also `plan`, the plan the user takes the course on (`learnerPlanForCourse`:
 * their seat's, or `free` when exploring it without one), so the sidebar can
 * draw a free seat's locked rows without their reason sentences (user,
 * 2026-11-30); null when they may not take it. Only the user's own rows are
 * read: the user comes from the session, never the query string.
 *
 * And `enrollUrl`, for a free plan only: the course's home page, where the
 * bar at the top of the course sends them to enroll (user, 2026-11-30). Null
 * on a paid plan, or when the course has no home page set. Tagged
 * `utm_source` (`withUtmSource`), so the site knows the visit came from here.
 */
export async function getMyOfferingHandler(
  request: Request,
): Promise<Response> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) {
    return new Response('Unauthorized', { status: 401 });
  }
  const slug = new URL(request.url).searchParams.get('slug');
  if (!slug) {
    return Response.json({ error: 'slug is required' }, { status: 400 });
  }
  const [windows, plan] = await Promise.all([
    getMyOfferingWindows(session.user.id, slug),
    learnerPlanForCourseSlug(session.user.id, slug),
  ]);
  const homePageUrl =
    plan === 'free'
      ? httpUrlOrNull((await getCourseCardSource(slug))?.homePageUrl ?? null)
      : null;
  const enrollUrl = homePageUrl ? withUtmSource(homePageUrl) : null;
  const picked = pickViewerOffering(windows, format(new Date(), 'yyyy-MM-dd'));
  return Response.json({
    startsOn: picked?.startsOn ?? null,
    plan,
    enrollUrl,
  });
}

export const Route = createFileRoute('/api/user/my-offering')({
  server: {
    handlers: { GET: ({ request }) => getMyOfferingHandler(request) },
  },
});

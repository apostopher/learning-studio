import { createFileRoute } from '@tanstack/react-router';
import { getCourseCardSource, getSubscribedCourseSlugs } from '#/db/course';
import { auth } from '#/lib/auth';
import { buildCourseCard, httpUrlOrNull } from '#/lib/course-card';
import { readPageMetaCached } from '#/lib/course-card.server';

/**
 * The course's home-page card (`?slug=`), shown when a free seat's preview
 * ends (user, 2026-11-30). `{ card: null }` when the course has no home page
 * set. A home page that cannot be read still gets a card, built from the
 * course's own name and cover (`buildCourseCard`).
 *
 * Only for someone who may open the course, and answered the same 404 for a
 * course they may not open as for one that does not exist, so it never says
 * which courses exist.
 */
export async function getCourseHomePageCardHandler(
  request: Request,
): Promise<Response> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response('Unauthorized', { status: 401 });

  const slug = new URL(request.url).searchParams.get('slug');
  if (!slug) {
    return Response.json({ error: 'slug is required' }, { status: 400 });
  }

  try {
    const allowed = await getSubscribedCourseSlugs(session.user.id);
    const source = allowed.includes(slug)
      ? await getCourseCardSource(slug)
      : null;
    if (!source) {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }

    const homePageUrl = httpUrlOrNull(source.homePageUrl);
    if (!homePageUrl) return Response.json({ card: null });

    let page = null;
    try {
      const read = await readPageMetaCached(homePageUrl);
      page = read.ok ? read.meta : null;
    } catch (error) {
      // The cache itself failing (Redis) must not cost the learner the card.
      console.error('Course home page cache failed:', error);
    }
    return Response.json({
      card: buildCourseCard({ homePageUrl, page, course: source }),
    });
  } catch (error) {
    console.error('Failed to build the course home page card:', error);
    return Response.json({ error: 'Failed to load card' }, { status: 500 });
  }
}

export const Route = createFileRoute('/api/course/home-page-card')({
  server: {
    handlers: {
      GET: ({ request }) => getCourseHomePageCardHandler(request),
    },
  },
});

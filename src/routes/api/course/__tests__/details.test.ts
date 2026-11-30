// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getSession,
  getCourseDetailsWithCache,
  getCourseDetails,
  getUserRoleNames,
  isSubscribedToCourseSlug,
  isCourseStaffBySlug,
  getCourseAccessBySlug,
} = vi.hoisted(() => ({
  getSession: vi.fn(),
  getCourseDetailsWithCache: vi.fn(),
  getCourseDetails: vi.fn(),
  getUserRoleNames: vi.fn(),
  isSubscribedToCourseSlug: vi.fn(),
  isCourseStaffBySlug: vi.fn(),
  getCourseAccessBySlug: vi.fn(),
}));

vi.mock('#/lib/auth', () => ({ auth: { api: { getSession } } }));
vi.mock('#/db/course', () => ({ getCourseDetailsWithCache, getCourseDetails }));
// This route carries a slug, not a course id, so the staff check is the
// slug-keyed one. The real module is drizzle-backed and would open a
// connection.
vi.mock('#/db/course-staff', () => ({ isCourseStaffBySlug }));
vi.mock('#/db/admin', () => ({ getUserRoleNames }));
vi.mock('#/db/lesson-access', () => ({
  isSubscribedToCourseSlug,
  // Rostered whenever subscribed: the old shortcut these tests were written
  // against. An explorer is set up by mocking this directly.
  getCourseAccessBySlug,
}));

import { getCourseDetailsHandler } from '../details';

const req = (query = '?slug=c1') =>
  new Request(`http://test/api/course/details${query}`);

// A trimmed stand-in for the real payload. Every field named here is one this
// route used to hand to anonymous callers. `videoProvider`/`videoRef`/
// `otherVideoIds` sit alongside `hasVideo` here to mirror the real
// `CourseDetails` shape (db/course.ts's `LessonDetails` carries all of them)
// — the handler strips all three before the response ships, which the
// assertions below prove. `videoProvider`/`videoRef` matter most: a bare Mux
// `videoRef` is directly streamable unless every asset is signed-policy-only,
// an operator setting this code cannot verify — shipping it would let a
// subscribed learner stream a video before satisfying its prerequisites.
// `version`, `versionNotes` and `contentUpdatedAt` are staff-only; the real
// payload never
// carries them, and the handler drops them should it ever.
const course = {
  id: 1,
  slug: 'c1',
  name: 'Course One',
  modules: [
    {
      id: 1,
      slug: 'm1',
      name: 'M1',
      dependsOn: [],
      lessons: [
        {
          id: 10,
          slug: 'a',
          name: 'A',
          videoProvider: 'mux',
          videoRef: 'ref-secret',
          otherVideoIds: [],
          version: '1.2',
          versionNotes: '1.2 rewrote the crosswind section',
          contentUpdatedAt: new Date(0),
          hasVideo: true,
          isAvailable: true,
          needsVideoWatch: true,
          dependsOn: [],
        },
      ],
    },
  ],
};

// What the route actually serves: same as `course`, minus every
// video-identifying field, plus this viewer's own answer to "am I reading
// this as its author". Taken as an argument rather than fixed, so every
// deep-equal below asserts the flag the payload SHOULD carry for that caller
// — the sidebar draws a filtered, locked tree whenever it is false, so a
// payload that carries the wrong one is the whole defect.
const learnerCourse = (viewingAsAuthor: boolean) => ({
  ...course,
  viewingAsAuthor,
  modules: course.modules.map((mod) => ({
    ...mod,
    lessons: mod.lessons.map(
      ({
        videoProvider: _videoProvider,
        videoRef: _videoRef,
        otherVideoIds: _otherVideoIds,
        version: _version,
        versionNotes: _versionNotes,
        contentUpdatedAt: _contentUpdatedAt,
        ...rest
      }) => rest,
    ),
  })),
});

describe('getCourseDetailsHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    getUserRoleNames.mockResolvedValue([]);
    isSubscribedToCourseSlug.mockResolvedValue(true);
    getCourseDetailsWithCache.mockResolvedValue(course);
    getCourseDetails.mockResolvedValue(course);
    isCourseStaffBySlug.mockResolvedValue(false);
    getCourseAccessBySlug.mockImplementation(
      async (userId: string, slug: string) => {
        const subscribed = await isSubscribedToCourseSlug(userId, slug);
        return { rostered: subscribed, subscribed };
      },
    );
  });

  it('serves a student exploring the course with no seat, as a learner', async () => {
    // An active offering in their organization (user, 2026-11-30).
    getCourseAccessBySlug.mockResolvedValue({
      rostered: false,
      subscribed: true,
    });

    const res = await getCourseDetailsHandler(req());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(learnerCourse(false));
  });

  it('keeps an admin the author of a course they can only explore', async () => {
    // Exploring lets anyone in; only a seat makes an admin take the course
    // as a student. Passing `subscribed` as `rostered` would lose the bypass.
    getUserRoleNames.mockResolvedValue(['admin']);
    getCourseAccessBySlug.mockResolvedValue({
      rostered: false,
      subscribed: true,
    });

    const res = await getCourseDetailsHandler(req());

    expect(await res.json()).toEqual(learnerCourse(true));
  });

  it('401s an anonymous caller without reading the course', async () => {
    getSession.mockResolvedValue(null);

    const res = await getCourseDetailsHandler(req());

    expect(res.status).toBe(401);
    // The payload carries the whole dependency graph — which lesson blocks
    // which — the enumeration source /api/lesson/video was hardened against,
    // so an anonymous request must not reach the reader at all.
    expect(getCourseDetailsWithCache).not.toHaveBeenCalled();
    expect(getCourseDetails).not.toHaveBeenCalled();
  });

  it('checks the session before validating input', async () => {
    getSession.mockResolvedValue(null);

    // A missing slug must not shortcut past auth into a 400 that confirms the
    // route exists and what it wants.
    expect((await getCourseDetailsHandler(req(''))).status).toBe(401);
  });

  it('403s a signed-in caller with no subscription to the course', async () => {
    isSubscribedToCourseSlug.mockResolvedValue(false);

    const res = await getCourseDetailsHandler(req());

    expect(res.status).toBe(403);
    expect(getCourseDetailsWithCache).not.toHaveBeenCalled();
    expect(getCourseDetails).not.toHaveBeenCalled();
  });

  it('serves a subscriber the video-identity-free shape', async () => {
    const res = await getCourseDetailsHandler(req());

    expect(res.status).toBe(200);
    // Not `course` — the handler must strip every video-identifying field
    // before this reaches the client, since nothing outside the playback
    // layer should learn a video's identity from this route.
    const body = await res.json();
    expect(body).toEqual(learnerCourse(false));
    const lesson = body.modules[0].lessons[0];
    expect(lesson).not.toHaveProperty('videoProvider');
    expect(lesson).not.toHaveProperty('videoRef');
    expect(lesson).not.toHaveProperty('otherVideoIds');
    expect(lesson).not.toHaveProperty('version');
    expect(lesson).not.toHaveProperty('versionNotes');
    expect(lesson).not.toHaveProperty('contentUpdatedAt');
    expect(isSubscribedToCourseSlug).toHaveBeenCalledWith('u1', 'c1');
  });

  it('serves an admin who is not subscribed, consistent with the rest of the gate', async () => {
    getUserRoleNames.mockResolvedValue(['admin']);
    isSubscribedToCourseSlug.mockResolvedValue(false);

    const res = await getCourseDetailsHandler(req());

    expect(res.status).toBe(200);
    // `viewingAsAuthor: true` — the sidebar reads this field to decide
    // whether to draw the unfiltered, unlocked tree, so an admin whose
    // payload said false would be shown locks on rows that open.
    expect(await res.json()).toEqual(learnerCourse(true));
  });

  it('serves a subject expert the tree of the course they staff, flagged as authored', async () => {
    isSubscribedToCourseSlug.mockResolvedValue(false);
    isCourseStaffBySlug.mockResolvedValue(true);

    const res = await getCourseDetailsHandler(req());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(learnerCourse(true));
    // The grant is tested against the slug being served, not "any course".
    expect(isCourseStaffBySlug).toHaveBeenCalledWith('u1', 'c1');
  });

  it('flags an enrolled subject expert as an author too', async () => {
    // The ordinary case, and the one a subscription-first short-circuit would
    // get wrong: staff are also students, so the SME who authors this course
    // is usually enrolled in it. Answering only for strangers would leave
    // exactly these people looking at a learner's filtered, locked tree.
    isSubscribedToCourseSlug.mockResolvedValue(true);
    isCourseStaffBySlug.mockResolvedValue(true);

    const res = await getCourseDetailsHandler(req());

    expect(await res.json()).toEqual(learnerCourse(true));
  });

  it('403s a subject expert on a course they do not staff', async () => {
    // The dependency graph is an enumeration surface. A grant on another
    // course buys nothing here.
    isSubscribedToCourseSlug.mockResolvedValue(false);
    isCourseStaffBySlug.mockImplementation(
      async (_userId: string, slug: string) => slug === 'biology',
    );

    const res = await getCourseDetailsHandler(req());

    expect(res.status).toBe(403);
    expect(getCourseDetailsWithCache).not.toHaveBeenCalled();
  });

  it('403s when the slug matches no course at all', async () => {
    isSubscribedToCourseSlug.mockResolvedValue(false);
    // An unknown slug joins to no staff row, so the answer is a plain false —
    // fail closed, with no separate existence check to forget.
    isCourseStaffBySlug.mockResolvedValue(false);

    const res = await getCourseDetailsHandler(req('?slug=ghost'));

    expect(res.status).toBe(403);
    expect(isCourseStaffBySlug).toHaveBeenCalledWith('u1', 'ghost');
  });

  it('asks nothing of the staff table for an admin', async () => {
    // The one short-circuit that must survive: org-wide authority settles it,
    // so an admin never pays the extra query. (A non-admin subscriber DOES
    // pay it — see the enrolled-subject-expert case above for why.)
    getUserRoleNames.mockResolvedValue(['admin']);
    isSubscribedToCourseSlug.mockResolvedValue(false);

    await getCourseDetailsHandler(req());

    expect(isCourseStaffBySlug).not.toHaveBeenCalled();
  });

  it('400s a signed-in request with no slug', async () => {
    const res = await getCourseDetailsHandler(req(''));

    expect(res.status).toBe(400);
    expect(getCourseDetailsWithCache).not.toHaveBeenCalled();
  });

  it('reads the same cached payload the server enforces against', async () => {
    await getCourseDetailsHandler(req());

    // The gate is a shared predicate but its inputs were not: the server read
    // getCourseDetailsWithCache (Redis) while this route read the uncached
    // getCourseDetails, and the browser then held that for 48h. After an admin
    // published a lesson or edited a dependency the sidebar and the server
    // could disagree in either direction — a row shown open that 403s, or a
    // row shown locked that opens.
    expect(getCourseDetailsWithCache).toHaveBeenCalledWith('c1');
    expect(getCourseDetails).not.toHaveBeenCalled();
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  getSubscribedCourseSlugs: vi.fn(),
  getCourseCardSource: vi.fn(),
  readPageMetaCached: vi.fn(),
}));
vi.mock('#/lib/auth', () => ({ auth: { api: { getSession: m.getSession } } }));
vi.mock('#/db/course', () => ({
  getSubscribedCourseSlugs: m.getSubscribedCourseSlugs,
  getCourseCardSource: m.getCourseCardSource,
}));
vi.mock('#/lib/course-card.server', () => ({
  readPageMetaCached: m.readPageMetaCached,
}));

import { getCourseHomePageCardHandler } from '../home-page-card';

const req = (slug = 'itps-uas') =>
  new Request(`http://t/api/course/home-page-card?slug=${slug}`);
const HOME =
  'https://itpscanada.com/courses/introduction-to-uas-testing-onsite/';

beforeEach(() => {
  vi.clearAllMocks();
  m.getSession.mockResolvedValue({ user: { id: 'u1' } });
  m.getSubscribedCourseSlugs.mockResolvedValue(['itps-uas']);
  m.getCourseCardSource.mockResolvedValue({
    name: 'ITPS 2 Week Intro',
    homePageUrl: HOME,
    coverImageUrl: 'https://blob.example/cover.webp',
  });
  m.readPageMetaCached.mockResolvedValue({
    ok: true,
    meta: {
      title: 'Intro to Flight Test',
      description: 'D',
      imageUrl: 'https://itpscanada.com/i.jpg',
      siteName: 'ITPS',
    },
  });
});

describe('getCourseHomePageCardHandler', () => {
  it('builds the card from the course home page the course points at', async () => {
    const res = await getCourseHomePageCardHandler(req());
    // The server's own read uses the bare address; only the link a person
    // follows is tagged.
    expect(m.readPageMetaCached).toHaveBeenCalledWith(HOME);
    expect(await res.json()).toEqual({
      card: {
        url: `${HOME}?utm_source=rmtpstudio`,
        siteName: 'ITPS',
        title: 'Intro to Flight Test',
        description: 'D',
        imageUrl: 'https://itpscanada.com/i.jpg',
      },
    });
  });

  it('answers no card for a course with no home page, without fetching anything', async () => {
    m.getCourseCardSource.mockResolvedValue({
      name: 'C',
      homePageUrl: null,
      coverImageUrl: null,
    });
    const res = await getCourseHomePageCardHandler(req());
    expect(await res.json()).toEqual({ card: null });
    expect(m.readPageMetaCached).not.toHaveBeenCalled();
  });

  it('still answers a card, from the course, when the page could not be read', async () => {
    m.readPageMetaCached.mockResolvedValue({ ok: false });
    const body = await (await getCourseHomePageCardHandler(req())).json();
    expect(body.card).toEqual({
      url: `${HOME}?utm_source=rmtpstudio`,
      siteName: 'itpscanada.com',
      title: 'ITPS 2 Week Intro',
      description: null,
      imageUrl: 'https://blob.example/cover.webp',
    });
  });

  it('still answers a card when the cache itself fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    m.readPageMetaCached.mockRejectedValue(new Error('redis down'));
    const body = await (await getCourseHomePageCardHandler(req())).json();
    expect(body.card.title).toBe('ITPS 2 Week Intro');
  });

  it('404s a course the learner cannot open, without reading it', async () => {
    m.getSubscribedCourseSlugs.mockResolvedValue(['other']);
    const res = await getCourseHomePageCardHandler(req());
    expect(res.status).toBe(404);
    expect(m.getCourseCardSource).not.toHaveBeenCalled();
  });

  it('401s without a session', async () => {
    m.getSession.mockResolvedValue(null);
    expect((await getCourseHomePageCardHandler(req())).status).toBe(401);
  });
});

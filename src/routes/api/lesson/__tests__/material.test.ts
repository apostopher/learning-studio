// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getSession,
  evaluateLessonGate,
  getCourseLessonMaterial,
  recordLessonVisit,
  settleProgress,
  getCourseLessonPoster,
} = vi.hoisted(() => ({
  getSession: vi.fn(),
  evaluateLessonGate: vi.fn(),
  getCourseLessonMaterial: vi.fn(),
  recordLessonVisit: vi.fn(),
  settleProgress: vi.fn(),
  getCourseLessonPoster: vi.fn(),
}));

vi.mock('#/lib/auth', () => ({ auth: { api: { getSession } } }));
vi.mock('#/lib/lesson-gating.server', () => ({ evaluateLessonGate }));
vi.mock('#/db/course-lesson-content', () => ({ getCourseLessonMaterial }));
vi.mock('#/db/lesson-visit', () => ({ recordLessonVisit }));
vi.mock('#/lib/settle-progress.server', () => ({ settleProgress }));
vi.mock('#/db/lesson-poster', () => ({ getCourseLessonPoster }));

import { getLessonMaterialHandler } from '../material';

const req = (query = '?lessonSlug=b&courseSlug=c1') =>
  new Request(`http://test/api/lesson/material${query}`);

const material = { lessonSlug: 'b', text: 'body', keyPoints: ['k'], quiz: [] };

const openGate = {
  courseSlug: 'c1',
  courseId: 7,
  isAdmin: false,
  subscribed: true,
  level: 'basic',
  outOfTier: null,
  lessonLock: { kind: 'open' },
  materialLock: { kind: 'open' },
  videoPreviewSeconds: null,
};

describe('getLessonMaterialHandler', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    evaluateLessonGate.mockResolvedValue(openGate);
    getCourseLessonMaterial.mockResolvedValue(material);
    settleProgress.mockResolvedValue(null);
  });

  it('401s an anonymous caller without touching the database', async () => {
    getSession.mockResolvedValue(null);
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(401);
    expect(getCourseLessonMaterial).not.toHaveBeenCalled();
    expect(evaluateLessonGate).not.toHaveBeenCalled();
  });

  it('403s a signed-in caller with no subscription', async () => {
    evaluateLessonGate.mockResolvedValue({ ...openGate, subscribed: false });
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(403);
    expect(getCourseLessonMaterial).not.toHaveBeenCalled();
  });

  it('returns the material, including text, when unlocked', async () => {
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.locked).toBe(false);
    // lesson-player-container feeds material.text into debrief generation, so
    // dropping it (as the old platform's endpoint did) breaks the debrief.
    expect(body.material.text).toBe('body');
    expect(body.adminBypass).toBe(false);
    // As the course the gate resolved has it, not as Disciplines does.
    expect(getCourseLessonMaterial.mock.calls).toEqual([['b', 7]]);
  });

  it('reports the video gate with the tab list and no material content', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      materialLock: { kind: 'video-locked' },
      videoPreviewSeconds: null,
    });
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    // Which tabs exist, so the strip shows each one locked before the
    // video is watched (user, 2026-11-30).
    expect(body).toEqual({
      locked: true,
      reason: 'video',
      tabs: { hasQuiz: false, hasBodyText: true, extraTab: undefined },
    });
    // Content must be structurally absent, not nulled — a nulled flat shape
    // leaks every column added to lesson_material later.
    expect(body).not.toHaveProperty('material');
    expect(JSON.stringify(body)).not.toContain('body"');
    expect(recordLessonVisit).not.toHaveBeenCalled();
  });

  it('names the blocking lesson when the lesson gate fails', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      lessonLock: {
        kind: 'lesson-locked',
        lessonSlug: 'a',
        moduleSlug: 'm1',
        lessonName: 'A',
        outstanding: [],
      },
    });
    const body = await (await getLessonMaterialHandler(req())).json();
    expect(body).toEqual({
      locked: true,
      reason: 'lesson',
      blockedBy: {
        lessonSlug: 'a',
        moduleSlug: 'm1',
        lessonName: 'A',
        outstanding: [],
      },
    });
  });

  it('names the blocking module when the module gate fails', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      lessonLock: { kind: 'module-locked', moduleSlug: 'm1', moduleName: 'M' },
    });
    const body = await (await getLessonMaterialHandler(req())).json();
    expect(body.reason).toBe('module');
    expect(body.blockedBy).toEqual({ moduleSlug: 'm1', moduleName: 'M' });
  });

  it('flags an admin bypass rather than hiding it', async () => {
    evaluateLessonGate.mockResolvedValue({ ...openGate, isAdmin: true });
    const body = await (await getLessonMaterialHandler(req())).json();
    expect(body.adminBypass).toBe(true);
  });

  it('404s an unknown lesson', async () => {
    evaluateLessonGate.mockResolvedValue(null);
    expect((await getLessonMaterialHandler(req())).status).toBe(404);
  });

  it('does not reveal whether material exists for a locked lesson', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      materialLock: { kind: 'video-locked' },
      videoPreviewSeconds: null,
    });
    getCourseLessonMaterial.mockResolvedValue(null);
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    expect((await res.json()).reason).toBe('video');
  });

  it('500s when the gate throws instead of showing a false lock', async () => {
    evaluateLessonGate.mockRejectedValue(new Error('db down'));
    const res = await getLessonMaterialHandler(req());
    // A gate failure must not read as "locked" — the student would be told to
    // watch a video they already watched, with no way to recover.
    expect(res.status).toBe(500);
  });

  it('400s when lessonSlug is missing, after the auth check', async () => {
    getSession.mockResolvedValue(null);
    expect((await getLessonMaterialHandler(req(''))).status).toBe(401);
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    expect((await getLessonMaterialHandler(req(''))).status).toBe(400);
  });

  it('400s when courseSlug is missing, before the gate', async () => {
    // The course can no longer be inferred from the lesson (Task 6a).
    const res = await getLessonMaterialHandler(req('?lessonSlug=b'));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/courseSlug/);
    expect(evaluateLessonGate).not.toHaveBeenCalled();
  });

  it('passes the session user id and both slugs to the gate', async () => {
    getSession.mockResolvedValue({ user: { id: 'u-real' } });
    await getLessonMaterialHandler(req('?lessonSlug=b&courseSlug=c-real'));
    expect(evaluateLessonGate).toHaveBeenCalledWith({
      userId: 'u-real',
      lessonSlug: 'b',
      courseSlug: 'c-real',
    });
  });
});

/**
 * Out-of-tier lessons. The gate reports both locks open for these — the course
 * is filtered to the pilot's level before the locks are evaluated — so the
 * only thing standing between a pilot and content outside their level is this
 * branch. Its two outcomes are asserted on the response AND, for the read-only
 * one, on `recordLessonVisit`: serving an archive must not look like attendance.
 */
describe('out-of-tier lessons', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    getCourseLessonMaterial.mockResolvedValue(material);
  });

  it('403s a lesson outside the level that was never completed, and names the level', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      level: 'intermediate',
      outOfTier: { readOnly: false },
    });
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(403);
    // The client turns this into copy naming the tier, so the level has to
    // travel with the refusal.
    expect(await res.json()).toEqual({
      error: 'out-of-tier',
      level: 'intermediate',
    });
    expect(getCourseLessonMaterial).not.toHaveBeenCalled();
  });

  it('403s a pilot with no level with level: null, so the client can say why', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      level: null,
      outOfTier: { readOnly: false },
    });
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'out-of-tier', level: null });
    expect(getCourseLessonMaterial).not.toHaveBeenCalled();
  });

  it('serves a completed out-of-tier lesson flagged read-only', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      level: 'intermediate',
      outOfTier: { readOnly: true },
    });
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      locked: false,
      adminBypass: false,
      readOnly: true,
      material,
    });
    expect(getCourseLessonMaterial.mock.calls).toEqual([['b', 7]]);
  });

  it('500s when the material cannot be read: an outage is not "no material"', async () => {
    evaluateLessonGate.mockResolvedValue(openGate);
    getCourseLessonMaterial.mockRejectedValue(new Error('db down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await getLessonMaterialHandler(req())).status).toBe(500);
    error.mockRestore();
  });

  it('records no visit for a read-only view — an archive is not attendance', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      level: 'intermediate',
      outOfTier: { readOnly: true },
    });
    await getLessonMaterialHandler(req());
    expect(recordLessonVisit).not.toHaveBeenCalled();
  });
});

/**
 * The visit record is the only completion signal a lesson with nothing to
 * watch ever gets, so these assert on what `recordLessonVisit` was CALLED
 * with, not on the response. A response can stay correct while the write
 * silently stops happening.
 */
describe('recording the visit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    evaluateLessonGate.mockResolvedValue(openGate);
    getCourseLessonMaterial.mockResolvedValue(material);
  });

  it('records the session user and the requested lesson when unlocked', async () => {
    await getLessonMaterialHandler(req());
    expect(recordLessonVisit).toHaveBeenCalledWith({
      userId: 'u1',
      lessonSlug: 'b',
    });
  });

  it('serves an unlocked response with null material when a lesson has none', async () => {
    // Video-only lessons are normal, and this used to 404 — which the client
    // turned into a page-level error that hid the video too. The visit is still
    // recorded, since the learner was let in.
    getCourseLessonMaterial.mockResolvedValue(null);
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      locked: false,
      adminBypass: false,
      material: null,
    });
    expect(recordLessonVisit).toHaveBeenCalledOnce();
  });

  it('does not record a locked lesson — a lock screen is a door you bounced off', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      materialLock: { kind: 'video-locked' },
      videoPreviewSeconds: null,
    });
    await getLessonMaterialHandler(req());
    expect(recordLessonVisit).not.toHaveBeenCalled();
  });

  it('does not record for an anonymous or unsubscribed caller', async () => {
    getSession.mockResolvedValue(null);
    await getLessonMaterialHandler(req());
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    evaluateLessonGate.mockResolvedValue({ ...openGate, subscribed: false });
    await getLessonMaterialHandler(req());
    expect(recordLessonVisit).not.toHaveBeenCalled();
  });

  it('still serves the material when the write fails', async () => {
    // The learner came here for the content. A dropped write self-corrects on
    // the next visit; a 500 here would cost them the lesson.
    recordLessonVisit.mockRejectedValue(new Error('db down'));
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ locked: false });
  });
});

describe('settling progress after a material visit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    evaluateLessonGate.mockResolvedValue(openGate);
    getCourseLessonMaterial.mockResolvedValue(material);
    recordLessonVisit.mockResolvedValue(undefined);
    settleProgress.mockResolvedValue(null);
  });

  it('settles for the session user and gate course, after the visit is recorded', async () => {
    const order: string[] = [];
    recordLessonVisit.mockImplementation(async () => {
      order.push('visit');
    });
    settleProgress.mockImplementation(async () => {
      order.push('settle');
      return null;
    });
    await getLessonMaterialHandler(req());
    expect(settleProgress).toHaveBeenCalledWith({
      userId: 'u1',
      courseSlug: 'c1',
    });
    expect(order).toEqual(['visit', 'settle']);
  });

  it('does not settle on a locked response', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      lessonLock: { kind: 'lesson-locked', lessonSlug: 'a', moduleSlug: 'm' },
    });
    await getLessonMaterialHandler(req());
    expect(settleProgress).not.toHaveBeenCalled();
  });

  it('does not settle on the read-only archive path', async () => {
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      level: 'intermediate',
      outOfTier: { readOnly: true },
    });
    await getLessonMaterialHandler(req());
    expect(settleProgress).not.toHaveBeenCalled();
  });

  it('still returns the material when settleProgress rejects', async () => {
    settleProgress.mockRejectedValue(new Error('boom'));
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    expect((await res.json()).material).toEqual(material);
  });
});

/**
 * A paid lesson on a free seat: the learner is told which tabs exist, so the
 * strip can show each one locked, and is sent nothing that is in them.
 */
describe('getLessonMaterialHandler on a plan lock', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      materialLock: { kind: 'plan-locked' },
      videoPreviewSeconds: 15,
    });
    getCourseLessonMaterial.mockResolvedValue({
      ...material,
      quiz: [{ id: 'q1' }],
      extraTab: 'jobOfTheDay',
    });
  });

  it('sends the tab list and none of the content', async () => {
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      locked: true,
      reason: 'plan',
      tabs: { hasQuiz: true, hasBodyText: true, extraTab: 'jobOfTheDay' },
    });
    expect(JSON.stringify(body)).not.toContain('body"');
    expect(body).not.toHaveProperty('material');
  });

  it('records no visit: a locked lesson was not read', async () => {
    await getLessonMaterialHandler(req());
    expect(recordLessonVisit).not.toHaveBeenCalled();
    expect(settleProgress).not.toHaveBeenCalled();
  });

  it('sends null tabs for a lesson with no material row', async () => {
    getCourseLessonMaterial.mockResolvedValue(null);
    const body = await (await getLessonMaterialHandler(req())).json();
    expect(body).toEqual({ locked: true, reason: 'plan', tabs: null });
  });
});

/**
 * A 3D Airmanship lesson held back whole: the page shows the video's poster
 * with the lock on it and the tab strip below (user, 2026-11-30), so the
 * response carries both, and still nothing of the lesson's content.
 */
describe('getLessonMaterialHandler on a held-back 3D lesson', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user: { id: 'u1' } });
    evaluateLessonGate.mockResolvedValue({
      ...openGate,
      lessonLock: { kind: 'plan-locked' },
      materialLock: { kind: 'plan-locked' },
    });
    getCourseLessonMaterial.mockResolvedValue({
      ...material,
      quiz: [{ id: 'q1' }],
      extraTab: 'jobOfTheDay',
    });
    getCourseLessonPoster.mockResolvedValue('https://img.example/p.jpg');
  });

  it('sends the poster and the tab list, and none of the content', async () => {
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      locked: true,
      reason: 'plan-lesson',
      tabs: { hasQuiz: true, hasBodyText: true, extraTab: 'jobOfTheDay' },
      poster: 'https://img.example/p.jpg',
    });
    expect(body).not.toHaveProperty('material');
    // The lesson as this course teaches it.
    expect(getCourseLessonPoster.mock.calls).toEqual([['b', 7]]);
    expect(recordLessonVisit).not.toHaveBeenCalled();
  });

  it('still answers the lock when the poster cannot be made', async () => {
    getCourseLessonPoster.mockRejectedValue(new Error('mux down'));
    const res = await getLessonMaterialHandler(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.reason).toBe('plan-lesson');
    expect(body.poster).toBeNull();
    expect(body.tabs).not.toBeNull();
  });

  it('sends null tabs for a lesson with no material row', async () => {
    getCourseLessonMaterial.mockResolvedValue(null);
    getCourseLessonPoster.mockResolvedValue(null);
    const body = await (await getLessonMaterialHandler(req())).json();
    expect(body).toEqual({
      locked: true,
      reason: 'plan-lesson',
      tabs: null,
      poster: null,
    });
  });
});

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  class ForbiddenError extends Error {
    constructor() {
      super('Forbidden');
      this.name = 'ForbiddenError';
    }
  }
  return {
    ForbiddenError,
    requirePermission: vi.fn(),
    updateCourse: vi.fn(),
    deleteCourse: vi.fn(),
  };
});
vi.mock('#/lib/admin-functions.server', () => ({
  ForbiddenError: m.ForbiddenError,
}));
vi.mock('#/lib/permissions.server', () => ({
  requirePermission: m.requirePermission,
}));
vi.mock('#/db/admin', () => ({
  updateCourse: m.updateCourse,
  deleteCourse: m.deleteCourse,
}));

import { deleteCourseHandler, patchCourseHandler } from '../courses.$courseId';

const COURSE = { id: 1, name: 'PPL', slug: 'ppl' };

function patchReq(body: unknown = { name: 'PPL' }): Request {
  return new Request('http://t/x', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function deleteReq(): Request {
  return new Request('http://t/x', { method: 'DELETE' });
}

beforeEach(() => {
  vi.clearAllMocks();
  m.requirePermission.mockResolvedValue({ userId: 'u1' });
  m.updateCourse.mockResolvedValue(COURSE);
  m.deleteCourse.mockResolvedValue({ ok: true });
});

describe('patchCourseHandler', () => {
  it('asks for course:update — org-level, not per-course', async () => {
    await patchCourseHandler(patchReq(), '1');
    expect(m.requirePermission).toHaveBeenCalledWith(
      expect.anything(),
      'course',
      'update',
    );
  });

  it('saves the course home page the admin typed', async () => {
    const res = await patchCourseHandler(
      patchReq({ name: 'PPL', homePageUrl: '  https://itps.ca/uas  ' }),
      '1',
    );
    expect(res.status).toBe(200);
    expect(m.updateCourse).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ homePageUrl: 'https://itps.ca/uas' }),
    );
  });

  it('clears the course home page when the field is emptied', async () => {
    await patchCourseHandler(patchReq({ name: 'PPL', homePageUrl: '' }), '1');
    expect(m.updateCourse.mock.calls[0][1].homePageUrl).toBeUndefined();
  });

  it.each([
    'itps.ca/uas',
    'ftp://itps.ca/uas',
    'javascript:alert(1)',
  ])('400s a home page that is not a web address: %s', async (homePageUrl) => {
    const res = await patchCourseHandler(
      patchReq({ name: 'PPL', homePageUrl }),
      '1',
    );
    expect(res.status).toBe(400);
    expect(m.updateCourse).not.toHaveBeenCalled();
  });

  it('403s when refused, without updating the course', async () => {
    m.requirePermission.mockRejectedValueOnce(new m.ForbiddenError());
    const res = await patchCourseHandler(patchReq(), '1');
    expect(res.status).toBe(403);
    expect(m.updateCourse).not.toHaveBeenCalled();
  });

  it('400s an unparseable course id before guarding', async () => {
    const res = await patchCourseHandler(patchReq(), 'nonsense');
    expect(res.status).toBe(400);
    expect(m.requirePermission).not.toHaveBeenCalled();
  });

  it('404s a missing course', async () => {
    m.updateCourse.mockResolvedValue(null);
    const res = await patchCourseHandler(patchReq(), '1');
    expect(res.status).toBe(404);
  });
});

describe('deleteCourseHandler', () => {
  it('asks for course:delete — org-level, not per-course', async () => {
    await deleteCourseHandler(deleteReq(), '1');
    expect(m.requirePermission).toHaveBeenCalledWith(
      expect.anything(),
      'course',
      'delete',
    );
  });

  it('403s when refused, without deleting the course', async () => {
    m.requirePermission.mockRejectedValueOnce(new m.ForbiddenError());
    const res = await deleteCourseHandler(deleteReq(), '1');
    expect(res.status).toBe(403);
    expect(m.deleteCourse).not.toHaveBeenCalled();
  });

  it('400s an unparseable course id before guarding', async () => {
    const res = await deleteCourseHandler(deleteReq(), 'nonsense');
    expect(res.status).toBe(400);
    expect(m.requirePermission).not.toHaveBeenCalled();
  });

  it('404s a missing course', async () => {
    m.deleteCourse.mockResolvedValue({ ok: false, reason: 'not-found' });
    const res = await deleteCourseHandler(deleteReq(), '1');
    expect(res.status).toBe(404);
  });

  it('409s with the remixer count while another course remixes it', async () => {
    m.deleteCourse.mockResolvedValue({
      ok: false,
      reason: 'remixed',
      remixerCount: 2,
    });
    const res = await deleteCourseHandler(
      new Request('http://t/x', { method: 'DELETE' }),
      '6',
    );
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error:
        '2 other courses remix this course. Un-remix it from each of them first, then delete it.',
      remixerCount: 2,
    });
  });
});

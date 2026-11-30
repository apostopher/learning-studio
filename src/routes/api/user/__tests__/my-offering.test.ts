// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMyOfferingSchemaForTest } from '#/data-hooks/use-my-offering';

const {
  getSession,
  getMyOfferingWindows,
  learnerPlanForCourseSlug,
  getCourseCardSource,
} = vi.hoisted(() => ({
  getSession: vi.fn(),
  getMyOfferingWindows: vi.fn(),
  learnerPlanForCourseSlug: vi.fn(),
  getCourseCardSource: vi.fn(),
}));
vi.mock('#/lib/auth', () => ({ auth: { api: { getSession } } }));
vi.mock('#/db/course-roster-access', () => ({
  getMyOfferingWindows,
  learnerPlanForCourseSlug,
}));
vi.mock('#/db/course', () => ({ getCourseCardSource }));

import { getMyOfferingHandler } from '../my-offering';

const req = (slug: string) =>
  new Request(`http://test/api/user/my-offering?slug=${slug}`);

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ user: { id: 'user-1' } });
  getMyOfferingWindows.mockResolvedValue([
    { startsOn: '2026-11-02', endsOn: '2026-11-13' },
  ]);
  getCourseCardSource.mockResolvedValue({
    name: 'ITPS',
    homePageUrl: 'https://itpscanada.com/courses/uas/',
    coverImageUrl: null,
  });
});

describe('getMyOfferingHandler', () => {
  it("answers a free plan with the course's home page to enroll at, in the shape the hook reads", async () => {
    learnerPlanForCourseSlug.mockResolvedValue('free');
    const res = await getMyOfferingHandler(req('itps'));
    expect(learnerPlanForCourseSlug).toHaveBeenCalledWith('user-1', 'itps');
    expect(getCourseCardSource).toHaveBeenCalledWith('itps');
    expect(useMyOfferingSchemaForTest.parse(await res.json())).toEqual({
      startsOn: '2026-11-02',
      plan: 'free',
      enrollUrl: 'https://itpscanada.com/courses/uas/?utm_source=rmtpstudio',
    });
  });

  it('answers free with no enroll link when the course has no home page', async () => {
    learnerPlanForCourseSlug.mockResolvedValue('free');
    getCourseCardSource.mockResolvedValue({
      name: 'ITPS',
      homePageUrl: null,
      coverImageUrl: null,
    });
    const body = await (await getMyOfferingHandler(req('itps'))).json();
    expect(body.enrollUrl).toBeNull();
  });

  it('answers free for a student exploring the course with no offering of it', async () => {
    getMyOfferingWindows.mockResolvedValue([]);
    learnerPlanForCourseSlug.mockResolvedValue('free');
    const body = await (await getMyOfferingHandler(req('itps'))).json();
    expect(body).toEqual({
      startsOn: null,
      plan: 'free',
      enrollUrl: 'https://itpscanada.com/courses/uas/?utm_source=rmtpstudio',
    });
  });

  it('offers no enroll link on a paid plan', async () => {
    learnerPlanForCourseSlug.mockResolvedValue('paid');
    const body = await (await getMyOfferingHandler(req('itps'))).json();
    expect(body.enrollUrl).toBeNull();
    expect(getCourseCardSource).not.toHaveBeenCalled();
  });

  it('answers a null plan for someone who may not take the course', async () => {
    getMyOfferingWindows.mockResolvedValue([]);
    learnerPlanForCourseSlug.mockResolvedValue(null);
    const res = await getMyOfferingHandler(req('itps'));
    expect(await res.json()).toEqual({
      startsOn: null,
      plan: null,
      enrollUrl: null,
    });
  });
});

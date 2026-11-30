// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMyOfferingSchemaForTest } from '#/data-hooks/use-my-offering';

const { getSession, getMyOfferingWindows, seatPlanForCourseSlug } = vi.hoisted(
  () => ({
    getSession: vi.fn(),
    getMyOfferingWindows: vi.fn(),
    seatPlanForCourseSlug: vi.fn(),
  }),
);
vi.mock('#/lib/auth', () => ({ auth: { api: { getSession } } }));
vi.mock('#/db/course-roster-access', () => ({
  getMyOfferingWindows,
  seatPlanForCourseSlug,
}));

import { getMyOfferingHandler } from '../my-offering';

const req = (slug: string) =>
  new Request(`http://test/api/user/my-offering?slug=${slug}`);

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({ user: { id: 'user-1' } });
  getMyOfferingWindows.mockResolvedValue([
    { startsOn: '2026-11-02', endsOn: '2026-11-13' },
  ]);
});

describe('getMyOfferingHandler', () => {
  it("answers the session user's seat plan on the course, in the shape the hook reads", async () => {
    seatPlanForCourseSlug.mockResolvedValue('free');
    const res = await getMyOfferingHandler(req('itps'));
    expect(seatPlanForCourseSlug).toHaveBeenCalledWith('user-1', 'itps');
    expect(useMyOfferingSchemaForTest.parse(await res.json())).toEqual({
      startsOn: '2026-11-02',
      plan: 'free',
    });
  });

  it('answers a null plan for someone on no offering', async () => {
    getMyOfferingWindows.mockResolvedValue([]);
    seatPlanForCourseSlug.mockResolvedValue(null);
    const res = await getMyOfferingHandler(req('itps'));
    expect(await res.json()).toEqual({ startsOn: null, plan: null });
  });
});

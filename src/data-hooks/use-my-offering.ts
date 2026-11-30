import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { dataKeys } from '#/data-hooks/keys';
import { SeatPlanSchema } from '#/types';

const myOfferingSchema = z.object({
  /** `YYYY-MM-DD`; null when the user is on no offering of the course. */
  startsOn: z.string().nullable(),
  /**
   * The plan the user takes the course on: their seat's, or `free` when
   * exploring it without one. Null when they may not take it.
   */
  plan: SeatPlanSchema.nullable(),
  /**
   * Where a free plan goes to enroll: the course's home page. Null on a paid
   * plan, or when the course has none.
   */
  enrollUrl: z.string().nullable(),
});

/** The response schema, exported so the endpoint's test parses with it. */
export const useMyOfferingSchemaForTest = myOfferingSchema;

/**
 * The start of the signed-in user's offering of one course, for its header,
 * and their seat plan on it, for the sidebar.
 * Backed by GET /api/user/my-offering.
 */
export function useMyOffering(courseSlug: string) {
  return useQuery({
    queryKey: dataKeys.myOffering(courseSlug),
    queryFn: async () => {
      const res = await fetch(
        `/api/user/my-offering?slug=${encodeURIComponent(courseSlug)}`,
      );
      if (!res.ok) {
        throw new Error(`Failed to load your offering (${res.status})`);
      }
      return myOfferingSchema.parse(await res.json());
    },
    enabled: courseSlug.length > 0,
    staleTime: 5 * 60_000,
  });
}

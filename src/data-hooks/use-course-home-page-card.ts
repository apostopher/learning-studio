import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { dataKeys } from '#/data-hooks/keys';

const courseCardSchema = z.object({
  url: z.string(),
  siteName: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  imageUrl: z.string().nullable(),
});

const responseSchema = z.object({ card: courseCardSchema.nullable() });

export type CourseCardData = z.infer<typeof courseCardSchema>;

/**
 * The course's home-page card, or null when the course has none. Backed by
 * GET /api/course/home-page-card. Asked for only where it is shown (`enabled`):
 * a free seat's preview.
 */
export function useCourseHomePageCard(courseSlug: string, enabled: boolean) {
  return useQuery({
    queryKey: dataKeys.courseHomePageCard(courseSlug),
    queryFn: async () => {
      const res = await fetch(
        `/api/course/home-page-card?slug=${encodeURIComponent(courseSlug)}`,
      );
      if (!res.ok) {
        throw new Error(`Failed to load the course page card (${res.status})`);
      }
      return responseSchema.parse(await res.json()).card;
    },
    enabled: enabled && courseSlug.length > 0,
    // The server keeps the page's facts for a day; an hour here is plenty.
    staleTime: 60 * 60_000,
  });
}

import { Link } from '@tanstack/react-router';
import { ImageIcon, Loader2 } from 'lucide-react';
import { OptimizedPicture } from '#/components/admin/optimized-picture';
import { CircularProgress } from '#/components/ui/circular-progress';
import type { MyCourse } from '#/data-hooks/use-my-courses';

type CourseCardProps = {
  course: MyCourse;
};

export const CourseCard = ({ course }: CourseCardProps) => {
  const hasCover = Boolean(course.imageUrlWebp ?? course.imageUrlAvif);

  const resume = course.resume;

  const linkProps =
    resume.kind === 'lesson'
      ? ({
          to: '/course/$courseSlug/modules/$moduleSlug/lessons/$lessonSlug',
          params: {
            courseSlug: course.slug,
            moduleSlug: resume.moduleSlug,
            lessonSlug: resume.lessonSlug,
          },
        } as const)
      : // Nothing to resume: fall back to the course route, whose beforeLoad
        // re-resolves and lands on the empty state.
        ({
          to: '/course/$courseSlug',
          params: { courseSlug: course.slug },
        } as const);

  return (
    <Link
      {...linkProps}
      className="group flex flex-col overflow-hidden rounded-xl border border-gray-6 bg-gray-2 transition-colors hover:border-gray-8"
    >
      <div className="relative aspect-video w-full overflow-hidden bg-gray-3">
        {/* Taken free: a free seat, or a course explored without one. The
            whole course opens, but paid lessons play their first 15 seconds
            (user, 2026-11-30). */}
        {course.access === 'free' ? (
          <span className="absolute start-3 [inset-block-start:0.75rem] z-10 rounded-full bg-accent-9 px-2.5 py-0.5 text-xs font-semibold tracking-wide text-accent-contrast uppercase">
            Preview
          </span>
        ) : null}
        {hasCover ? (
          <OptimizedPicture
            avifUrl={course.imageUrlAvif}
            webpUrl={course.imageUrlWebp}
            alt={`${course.name} cover`}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div
            data-testid="cover-fallback"
            className="flex h-full w-full items-center justify-center text-gray-8"
          >
            <ImageIcon className="h-8 w-8" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="flex items-center gap-3 p-5">
        <h3 className="min-w-0 flex-1 truncate text-base font-semibold text-primary">
          {course.name}
        </h3>
        {/* The progress ring is swapped for a spinner while this card's own
            navigation is in flight. Both are rendered and CSS picks one, so
            the swap needs no React state — TanStack Router already sets
            data-transitioning on the Link for exactly this. */}
        <span className="course-card__status relative inline-flex shrink-0">
          <CircularProgress
            value={course.percent}
            size={32}
            strokeWidth={8}
            ariaLabel={`${course.name} progress`}
            className="course-card__progress"
          />
          <Loader2
            aria-hidden="true"
            className="course-card__spinner absolute inset-0 m-auto h-4 w-4 animate-spin"
          />
        </span>
      </div>
    </Link>
  );
};

import type { MyCourse } from '#/data-hooks/use-my-courses';
import { CourseCard } from './course-card';

type MyCoursesSectionsProps = {
  courses: readonly MyCourse[];
};

const CourseGrid = ({ courses }: { courses: readonly MyCourse[] }) => (
  <ul className="course-grid grid-auto-fit list-none p-0">
    {courses.map((course) => (
      <li key={course.id}>
        <CourseCard course={course} />
      </li>
    ))}
  </ul>
);

/**
 * /app's courses in two sections (user, 2026-11-30): "Your courses", the
 * ones taken in full (a paid seat, or authored), then "Explore courses", the
 * ones taken free (a free seat, or any course of the organization with an
 * active offering), each marked Preview. A section with nothing in it is left
 * out. Presentational and hookless.
 */
export const MyCoursesSections = ({ courses }: MyCoursesSectionsProps) => {
  const yours = courses.filter((course) => course.access !== 'free');
  const explore = courses.filter((course) => course.access === 'free');
  return (
    <div className="flex flex-col gap-10">
      {yours.length > 0 ? (
        <section aria-labelledby="your-courses" className="flex flex-col gap-4">
          <h2 id="your-courses" className="text-lg font-semibold text-primary">
            Your courses
          </h2>
          <CourseGrid courses={yours} />
        </section>
      ) : null}
      {explore.length > 0 ? (
        <section
          aria-labelledby="explore-courses"
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-1">
            <h2
              id="explore-courses"
              className="text-lg font-semibold text-primary"
            >
              Explore courses
            </h2>
            <p className="text-sm text-secondary">
              Preview any course. Enroll to unlock the full lessons.
            </p>
          </div>
          <CourseGrid courses={explore} />
        </section>
      ) : null}
    </div>
  );
};

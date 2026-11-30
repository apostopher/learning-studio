import {
  useAcknowledgeLevelChange,
  useMyLevel,
} from '#/data-hooks/use-my-level';
import { useMyOffering } from '#/data-hooks/use-my-offering';
import { LEVEL_LABELS } from '#/lib/level-labels';
import { AlertBar } from './alert-bar';
import { CourseLevelBanner } from './course-level-banner';
import { EnrollBar } from './enroll-bar';

type CourseLevelBannerForCourseProps = {
  courseSlug: string;
};

/**
 * The data-fetching half of the course's AlertBar: the enroll offer on a
 * course taken free, and the level-change notice. `useMyLevel`'s
 * `pendingChange` feeds `CourseLevelBanner`, and dismissing it calls
 * `useAcknowledgeLevelChange` — both already existed from Task 7, wired up
 * here for the first time.
 *
 * Kept separate from `CourseLevelBannerContainer` (which extracts
 * `courseSlug` from routing) so this half needs only a `QueryClientProvider`
 * to render in a test, not a full router.
 */
export const CourseLevelBannerForCourse = ({
  courseSlug,
}: CourseLevelBannerForCourseProps) => {
  const { data } = useMyLevel(courseSlug);
  const acknowledge = useAcknowledgeLevelChange(courseSlug);
  const pending = data?.pendingChange ?? null;
  // The same cached query the sidebar holds for this course.
  const offering = useMyOffering(courseSlug);

  return (
    <AlertBar>
      {pending ? (
        <CourseLevelBanner
          level={LEVEL_LABELS[pending.level]}
          source={pending.source}
          message={pending.message}
          onDismiss={() => acknowledge.mutate(pending.id)}
        />
      ) : offering.data?.plan === 'free' ? (
        // Taken free: the standing offer to enroll (user, 2026-11-30). A
        // level-change notice wins the bar while one is pending; it is
        // dismissed once, and this comes back.
        <EnrollBar enrollUrl={offering.data.enrollUrl} />
      ) : null}
    </AlertBar>
  );
};

import { ArrowUpRight } from 'lucide-react';

type EnrollBarProps = {
  /** The course's home page, where enrolling happens; null when it has none. */
  enrollUrl: string | null;
};

/**
 * The upsell on a course taken free (a free seat, or a student exploring it
 * without one): a line in the AlertBar at the top of every page of the
 * course, for as long as they are on it (user, 2026-11-30). Not dismissible.
 *
 * With a home page, "Enroll" opens it in a new tab, so the lesson they were
 * on is still there. Without one there is nowhere to send them, so the line
 * names who to contact instead of offering a dead button.
 *
 * `text-white` for the same reason as `CourseLevelBanner`: the bar's colour
 * is configured per deployment with no paired contrast token, and white is
 * what clears AA on it. The button inverts it. Presentational and hookless.
 */
export const EnrollBar = ({ enrollUrl }: EnrollBarProps) => (
  // biome-ignore lint/a11y/useSemanticElements: role=status is the live-region semantic; <output> would carry irrelevant form-control semantics
  <div
    role="status"
    className="flex w-full items-center justify-center gap-4 text-white"
  >
    {enrollUrl ? (
      <>
        <p className="text-sm">To access this full course, enroll.</p>
        <a
          href={enrollUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="enroll-bar__button inline-flex shrink-0 items-center gap-1 rounded-md bg-white px-3 py-1 text-sm font-semibold"
        >
          Enroll
          <ArrowUpRight className="size-4" aria-hidden="true" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </>
    ) : (
      <p className="text-sm">Contact ITPS to access this full course.</p>
    )}
  </div>
);

import { Link } from '@tanstack/react-router';
import type { LessonLock } from '#/lib/lesson-gating';
import { lessonLockSentence } from '#/lib/lock-copy';
import { CircularProgress } from '../ui/circular-progress';
import type { LessonRing } from './compute-lesson-ring';
import { LessonLockIcon } from './lesson-lock-icon';

type LessonLike = {
  slug: string;
  name: string;
  /** Open to the pilot but not required of them: no ring, says "Optional". */
  optional?: boolean;
};

type LessonLinkProps = {
  courseSlug: string;
  moduleSlug: string;
  lesson: LessonLike;
  rank: number;
  isActive: boolean;
  progressPercent: number;
  /** Debrief-aware ring state; absent renders the plain lesson-progress ring. */
  ring?: LessonRing;
  /** Absent or `{ kind: 'open' }` renders the row with no lock affordance. */
  lock?: LessonLock;
  /**
   * Show the lock icon but not the reason sentence, which stays in the row's
   * accessible name (screen-reader-only): a free seat's rows (user,
   * 2026-11-30). The reason must still reach assistive tech, or the row reads
   * as an unexplained lock.
   */
  reasonHidden?: boolean;
};

/**
 * The reason a locked row states, as a full sentence — never "Locked".
 * Rendered as visible text inside the link, which makes it part of the row's
 * accessible name: the explanation survives on touch and for screen readers,
 * not just on hover. The lock icon beside it is decorative and aria-hidden, so
 * the reason is announced exactly once.
 */
function lockReason(lock: LessonLock, courseSlug: string): string | null {
  if (lock.kind === 'open') return null;
  return lessonLockSentence(lock, courseSlug);
}

export const LessonLink = ({
  courseSlug,
  moduleSlug,
  lesson,
  rank,
  isActive,
  progressPercent,
  ring,
  lock,
  reasonHidden = false,
}: LessonLinkProps) => {
  const reason = lock ? lockReason(lock, courseSlug) : null;
  // A 3D lesson closed to this pilot says why on its own page; the same
  // sentence under every row of the group would only be noise.
  const reasonOutOfSight = reasonHidden || lock?.kind === 'plan-locked';

  const classes = [
    'sidebar-focus-ring',
    'flex items-center gap-2',
    'ps-sidebar-lesson-indent pe-sidebar-row-inline py-sidebar-row-block',
    'text-sm',
    'rounded-sidebar-row',
    'hover:bg-gray-a3 hover:text-primary',
    // Optional lessons step back a shade; required ones keep today's look.
    isActive
      ? 'sidebar-row-active'
      : lesson.optional
        ? 'text-tertiary'
        : 'text-secondary',
  ].join(' ');

  return (
    <Link
      to="/course/$courseSlug/modules/$moduleSlug/lessons/$lessonSlug"
      params={{ courseSlug, moduleSlug, lessonSlug: lesson.slug }}
      aria-current={isActive ? 'page' : undefined}
      viewTransition
      className={classes}
    >
      <span
        aria-hidden="true"
        className="tabular-nums text-tertiary text-xs font-medium shrink-0"
      >
        {String(rank).padStart(2, '0')}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="break-words">{lesson.name}</span>
        {reason ? (
          <span
            className={reasonOutOfSight ? 'sr-only' : 'text-xs text-tertiary'}
          >
            {reason}
          </span>
        ) : null}
      </span>
      {reason ? <LessonLockIcon /> : null}
      {lesson.optional ? (
        // In place of the ring: optional work is not tracked as progress.
        <span className="shrink-0 text-xs text-tertiary">Optional</span>
      ) : (
        <CircularProgress
          value={ring?.percent ?? progressPercent}
          // 20px is too small for a legible glyph, so a badge gets 24.
          size={ring?.badge ? 24 : 20}
          strokeWidth={10}
          ariaLabel={ring?.ariaLabel ?? `Lesson ${lesson.name} progress`}
          badge={ring?.badge ?? undefined}
          showLabel={false}
        />
      )}
    </Link>
  );
};

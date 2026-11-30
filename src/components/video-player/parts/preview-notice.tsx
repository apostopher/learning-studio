import { Lock } from 'lucide-react';
import { motion } from 'motion/react';
import type { ReactNode } from 'react';

/**
 * A quick fade (user, 2026-11-30): in fast enough to read as a response to
 * the video stopping, out faster still when Play restarts the preview.
 * Opacity only, so it needs no reduced-motion variant.
 */
const FADE = {
  initial: { opacity: 0 },
  animate: {
    opacity: 1,
    transition: { duration: 0.18, ease: [0.2, 0.8, 0.2, 1] },
  },
  exit: { opacity: 0, transition: { duration: 0.12, ease: 'easeIn' } },
} as const;

type PreviewNoticeProps = {
  /** How much of the video the preview plays. */
  seconds: number;
  /** The course's home-page card (`CourseHomePageCard`), when it has one. */
  card?: ReactNode;
};

/**
 * Shown when a preview reaches its cap (a free seat on a paid lesson): the
 * video stops, and this says why and what would change it, rather than
 * leaving a player that just halted. Same structure and voice as
 * `CoverageNotice`. Presentational and hookless.
 *
 * Opaque and blurred over the frozen frame (user, 2026-11-30), so the notice
 * and the card read as the subject, not the video. Clicks pass through to the
 * player (Play restarts the preview) everywhere but the card.
 */
export const PreviewNotice = ({ seconds, card }: PreviewNoticeProps) => (
  <motion.div
    role="status"
    className="vp-preview-ended pointer-events-none"
    {...FADE}
  >
    <div className="vp-preview-ended-content">
      <span className="flex size-10 items-center justify-center rounded-full bg-gray-a3 text-secondary">
        <Lock className="size-5" aria-hidden="true" />
      </span>
      <p className="text-base font-medium text-primary">Preview ended</p>
      <p className="text-sm text-secondary">
        This is a paid lesson, and your plan plays the first {seconds} seconds
        of its video. Contact your supervisor for full access.
      </p>
      {card ? (
        <div className="pointer-events-auto mt-3 w-full">{card}</div>
      ) : null}
    </div>
  </motion.div>
);

import { Lock } from 'lucide-react';

type LockedLessonPosterProps = {
  lessonName: string;
  /** Why it is locked and what would open it. */
  sentence: string;
  /** The video's poster frame; null draws the player's plain dark surface. */
  poster: string | null;
};

/**
 * A lesson held back whole (a 3D Airmanship lesson for a free seat or a pilot
 * with no level): the video's poster where the player would be, with the lock
 * and its reason on it (user, 2026-11-30). Nothing plays; the tabs show,
 * locked, below.
 *
 * Drawn in the player's own frame (`.video-player` / `.vp-video-area`) so the
 * page keeps its shape. Presentational and hookless.
 */
export const LockedLessonPoster = ({
  lessonName,
  sentence,
  poster,
}: LockedLessonPosterProps) => (
  <div className="video-player" data-status="locked">
    <div className="vp-video-area">
      {poster ? (
        <img
          className="vp-locked-poster"
          src={poster}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
        />
      ) : null}
      {/* biome-ignore lint/a11y/useSemanticElements: role=status is the live-region semantic; <output> would carry irrelevant form-control semantics */}
      <div role="status" className="vp-locked-scrim">
        <div className="vp-preview-ended-content vp-locked-card">
          <span className="vp-locked-icon">
            <Lock className="size-6" aria-hidden="true" />
          </span>
          <p className="text-lg font-semibold">{lessonName} is locked</p>
          <p className="text-sm">{sentence}</p>
        </div>
      </div>
    </div>
  </div>
);

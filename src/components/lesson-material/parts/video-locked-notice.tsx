import { Lock } from 'lucide-react';

type VideoLockedNoticeProps = {
  /** The tab's label, as the learner reads it. */
  subject: string;
};

/**
 * Why one tab of a lesson is locked before its video is watched, and what
 * opens it. Same structure and voice as `PlanLockedNotice`. Presentational
 * and hookless.
 */
export const VideoLockedNotice = ({ subject }: VideoLockedNoticeProps) => (
  // biome-ignore lint/a11y/useSemanticElements: role=status is the live-region semantic; <output> would carry irrelevant form-control semantics
  <div
    role="status"
    className="flex flex-col items-center gap-3 rounded-lg border border-gray-6 bg-gray-2 px-6 py-10 text-center"
  >
    <span className="flex size-10 items-center justify-center rounded-full bg-gray-a3 text-secondary">
      <Lock className="size-5" aria-hidden="true" />
    </span>
    <p className="text-base font-medium text-primary">{subject} locked</p>
    <p className="text-sm text-secondary">
      Watch the video to unlock {subject}.
    </p>
  </div>
);

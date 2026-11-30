import { useQueryClient } from '@tanstack/react-query';
import { useSetAtom } from 'jotai';
import { useCallback, useEffect } from 'react';
import { debriefFeedbackAtom, justFinishedDebriefAtom } from '#/atoms/debrief';
import { LessonError } from '#/components/lesson-main/parts/lesson-error';
import { useCourseProgressSummary } from '#/data-hooks/use-course-progress-summary';
import { useSectionTapRecorder } from '#/data-hooks/use-record-section-tap';
import { queryKeys } from '#/hooks/data/keys';
import { useCourseDetails } from '#/hooks/data/use-course-details';
import { useLessonMaterial } from '#/hooks/data/use-lesson-material';
import { useLessonVideo } from '#/hooks/data/use-lesson-video';
import {
  computeMaterialPanelState,
  isSectionTapRecordingEnabled,
} from './compute-material-panel-state';
import {
  playbackHasCaptions,
  showsTranscriptDebriefSection,
} from './compute-transcript-debrief';
import { LessonMaterialView } from './lesson-material';
import { LessonMaterialSkeleton } from './lesson-material-skeleton';
import { AdminPreviewNote } from './parts/admin-preview-note';
import { DebriefPanelContainer } from './parts/debrief-panel-container';
import { LessonDebriefSection } from './parts/lesson-debrief-section';
import { MaterialLocked } from './parts/material-locked';
import { PlanLockedMaterial } from './plan-locked-material';

type LessonMaterialWrapperProps = {
  lessonSlug: string;
  courseSlug: string;
};

export const LessonMaterialWrapper = ({
  lessonSlug,
  courseSlug,
}: LessonMaterialWrapperProps) => {
  const queryClient = useQueryClient();
  // The lesson as the route names it — both queries and every write below
  // are per course (see `LessonRef`).
  const lessonRef = { courseSlug, lessonSlug };
  const query = useLessonMaterial(lessonRef);
  const details = useCourseDetails(courseSlug);
  // The same cached query the player made — read here only to learn whether
  // the video has a caption track, which is what decides whether a lesson
  // without body text (no material row, or one with an empty body) can still
  // offer a transcript-sourced debrief.
  const video = useLessonVideo(lessonRef);
  const transcriptUsable = playbackHasCaptions(video.data);

  // Lesson slugs are globally unique (`lessons.slug` carries a UNIQUE
  // constraint), so this needs no module to scope it — which is just as well,
  // since this component is never given one.
  const lesson = details.data?.modules
    .flatMap((mod) => mod.lessons)
    .find((l) => l.slug === lessonSlug);

  const state = computeMaterialPanelState(query);

  // The same cached rollup the sidebar ring reads, so the Debrief tab opens
  // first exactly when the ring shows D.
  const progress = useCourseProgressSummary(courseSlug);
  const debriefFacts = progress.data?.lessons.find(
    (l) => lesson !== undefined && l.lessonId === lesson.id,
  )?.debrief;

  // A just-finished attempt's report lasts only while the pilot stays on the
  // lesson: leaving it (another lesson, or off the lesson page) ends it, so
  // any later visit during the retake wait shows only the countdown.
  // Viper's feedback on the last answer goes with it.
  const setJustFinished = useSetAtom(justFinishedDebriefAtom);
  const setFeedback = useSetAtom(debriefFeedbackAtom);
  useEffect(() => {
    const leaving = lessonSlug;
    return () => {
      setJustFinished((current) =>
        current?.lessonSlug === leaving ? null : current,
      );
      setFeedback((current) =>
        current?.lessonSlug === leaving ? null : current,
      );
    };
  }, [lessonSlug, setJustFinished, setFeedback]);

  // Only record taps once the panel is actually showing material, AND the
  // lesson is not a read-only archive view — a tab the learner never saw
  // must not count toward their progress, and neither must a tap on content
  // completed at an earlier level. See isSectionTapRecordingEnabled's own
  // tests for this decision (this component cannot be rendered under Vitest).
  const recordSectionTap = useSectionTapRecorder({
    courseSlug,
    lessonSlug,
    enabled: isSectionTapRecordingEnabled(state),
  });

  const onRetry = useCallback(() => {
    queryClient.invalidateQueries({
      queryKey: queryKeys.lessonMaterial({ courseSlug, lessonSlug }),
    });
  }, [queryClient, courseSlug, lessonSlug]);

  switch (state.kind) {
    case 'loading':
      return <LessonMaterialSkeleton />;
    // This used to `return null` — a blank panel with no message and no retry,
    // which is the silent failure the governing UX principle forbids. It also
    // matters more now that the branch has a real 500 path
    // (lesson-gating.server.ts throws on a missing cached payload).
    case 'error':
      return (
        <LessonError
          message={state.message}
          onRetry={onRetry}
          subject="this lesson"
        />
      );
    // Nothing authored for this lesson — so no tab strip, and no error either:
    // the lesson is open and its video is above. The debrief still belongs to
    // the learner though, so it renders on its own below the video, generated
    // from the video's transcript. Not on a read-only lesson, which has no
    // debrief clock (call 12) — the same rule as the Debrief tab.
    case 'empty':
      return showsTranscriptDebriefSection({
        transcriptUsable,
        readOnly: state.readOnly,
      }) ? (
        <LessonDebriefSection>
          <DebriefPanelContainer
            courseSlug={courseSlug}
            lessonSlug={lessonSlug}
            readOnly={state.readOnly}
            headingLevel={3}
          />
        </LessonDebriefSection>
      ) : null;
    case 'locked':
      // A paid lesson on a free seat, a video not yet watched, or a 3D
      // Airmanship lesson held back whole: the whole tab strip, each tab
      // locked and saying why.
      if (
        (state.lock.reason === 'plan' ||
          state.lock.reason === 'video' ||
          state.lock.reason === 'plan-lesson') &&
        state.lock.tabs
      ) {
        return (
          <PlanLockedMaterial
            reason={state.lock.reason}
            tabs={state.lock.tabs}
            courseSlug={courseSlug}
            transcriptUsable={transcriptUsable}
          />
        );
      }
      // A held-back lesson with no material: the poster above already says
      // why, so there is nothing to add.
      if (state.lock.reason === 'plan-lesson') return null;
      return <MaterialLocked lock={state.lock} courseSlug={courseSlug} />;
    case 'ready':
      return (
        <>
          {state.adminBypass ? <AdminPreviewNote /> : null}
          <LessonMaterialView
            material={state.material}
            courseSlug={courseSlug}
            transcriptUsable={transcriptUsable}
            onTabSelected={recordSectionTap}
            readOnly={state.readOnly}
            debriefFacts={debriefFacts}
          />
        </>
      );
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
};

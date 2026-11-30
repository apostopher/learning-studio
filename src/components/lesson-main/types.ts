import type {
  VideoCaption,
  VideoPreview,
} from '#/components/video-player/types';
import type { LockedMaterialResponse } from '#/lib/lesson-gating';
import type { VideoLang } from '#/lib/video-languages';

export type VideoFetchState =
  | { status: 'fetching' }
  | { status: 'rendering' }
  | { status: 'error'; message: string; onRetry: () => void }
  | {
      status: 'ready';
      src: string;
      /** How `src` must be played — threaded through to `VideoPlayer`/`VideoPlayerContainer`'s `kind` prop. */
      kind: 'hls' | 'file';
      poster?: string;
      /** Caption files for this video, in the played language; empty when the provider has none. */
      captions: VideoCaption[];
      /** True when the provider has no caption track at all for this video (e.g. Mux). */
      captionsUnavailable: boolean;
      /** The language actually playing (`en` when the preference had no match). */
      lang: VideoLang;
      /** Every language this lesson offers, `en` first — drives the player's menu. */
      languages: VideoLang[];
      /** Only the opening plays: a free seat on a paid lesson. */
      preview?: VideoPreview;
      /**
       * Re-resolves this video's playback (fetches a fresh signed URL/token
       * from the server). Both providers' URLs are signed and expire —
       * Synthesia via an `Expires` query param, Mux via a 1-hour JWT — and
       * hls.js only discovers that mid-playback, on the next segment fetch,
       * not at load time. `VideoPlayerContainer` calls this the moment
       * `attachMedia`'s HLS error handler reports a fatal 401/403 (see
       * `attach-media.ts`), and offers it again from the error UI's manual
       * Retry action. Never called from a timer or from `expiresInSeconds`:
       * that number is relative to when the server resolved playback, not to
       * now, and a cached response can under-report the remaining time — the
       * only trustworthy trigger is the observed failure itself.
       *
       * Returns the refetch's promise: the player waits for it to settle
       * before re-attaching (see `VideoPlayerContainer`'s `onSourceExpired`).
       */
      onRetry: () => unknown;
    };

export type LessonMainState =
  | { kind: 'course-loading' }
  | { kind: 'course-error'; message: string; onRetry: () => void }
  /*
   * There is deliberately no 'material-error' state. A lesson is allowed to
   * have no material at all, and a material query that fails must not take the
   * video down with it — /api/lesson/playback enforces the same gate
   * server-side, and the material panel reports its own failure with its own
   * retry. See computeLessonMainState.
   */
  | { kind: 'not-found'; lessonSlug: string }
  /**
   * Carries the slugs because this branch now renders the
   * material panel too. It used to render nothing but a card, which meant a
   * lesson without a video had no tabs, no key points and no way to reach a
   * debrief — the lesson was literally unreadable.
   */
  | {
      kind: 'no-video';
      lessonName: string;
      lessonSlug: string;
      courseSlug: string;
      /**
       * `needsVideoWatch` — the admin's own statement that a video belongs
       * here, and so the only honest way to tell "still being built" apart
       * from "reading-only by design".
       */
      videoExpected: boolean;
    }
  | {
      kind: 'locked';
      lessonName: string;
      /** For the material panel a `plan-lesson` lock shows below the poster. */
      lessonSlug: string;
      courseSlug: string;
      lock: Extract<
        LockedMaterialResponse,
        { reason: 'lesson' | 'module' | 'plan-lesson' }
      >;
    }
  | {
      kind: 'ready';
      lessonName: string;
      lessonSlug: string;
      courseSlug: string;
      videoState: VideoFetchState;
    }
  /**
   * The pilot completed this lesson at an earlier level; it now sits outside
   * their current tier. Content is served — video and material alike — but
   * nothing done here is recorded (see isMaterialReadOnly and the write-side
   * guards in LessonPlayerContainer / LessonMaterialWrapper / the quiz and
   * debrief containers).
   *
   * A distinct axis from 'no-video', not a specialisation of it: a read-only
   * lesson can carry a video or not, so `videoState` is nullable here the
   * same way 'no-video' has none at all.
   */
  | {
      kind: 'read-only';
      lessonName: string;
      lessonSlug: string;
      courseSlug: string;
      videoState: VideoFetchState | null;
      /** `needsVideoWatch` — only meaningful when `videoState` is null. */
      videoExpected: boolean;
    };

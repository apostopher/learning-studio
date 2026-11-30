import type { VideoPreview } from './types';

/**
 * The rules of a preview (a free seat on a paid lesson plays only the
 * opening), pure so they can be tested without rendering the player.
 *
 * On Mux the stream itself ends near the cap; these hold the player to the
 * cap exactly. On Synthesia the server serves a clip of the opening (see
 * `synthesia-preview.server.ts`); these hold the player to the cap exactly.
 */

/** Slack for "at the cap": `timeupdate` lands every ~250ms. */
const CAP_EPSILON_SECONDS = 0.25;

/** A seek target, held inside the preview. */
export function clampToPreview(
  time: number,
  preview: VideoPreview | undefined,
): number {
  return preview ? Math.min(time, preview.seconds) : time;
}

/** Whether playback has reached the cap and must stop there. */
export function hasReachedPreviewCap(
  currentTime: number,
  preview: VideoPreview | undefined,
): boolean {
  return preview !== undefined && currentTime >= preview.seconds;
}

/** Where Play should start from: back to 0:00 once the preview is used up. */
export function previewPlayFrom(
  currentTime: number,
  preview: VideoPreview | undefined,
): number | null {
  return preview && currentTime >= preview.seconds - CAP_EPSILON_SECONDS
    ? 0
    : null;
}

/** The length the clock and scrubber show: the whole video, when known. */
export function displayDuration(
  mediaDuration: number,
  preview: VideoPreview | undefined,
): number {
  return preview?.fullDurationSeconds ?? mediaDuration;
}

/** Paused at the cap: the moment to say the preview is over and why. */
export function isPreviewEnded(
  playback: { paused: boolean; currentTime: number },
  preview: VideoPreview | undefined,
): boolean {
  return (
    preview !== undefined &&
    playback.paused &&
    playback.currentTime >= preview.seconds - CAP_EPSILON_SECONDS
  );
}

/**
 * How long before the cap a preview's sound fades out (user, 2026-11-30), so
 * the stop at the cap does not cut off mid-word.
 */
export const PREVIEW_FADE_SECONDS = 3;

/**
 * How loud a preview plays at this moment, as a share of the volume the
 * learner chose: 1 until the last `PREVIEW_FADE_SECONDS`, then easing to 0 at
 * the cap. Always 1 without a preview.
 */
export function previewFadeFactor(
  currentTime: number,
  preview: VideoPreview | undefined,
): number {
  if (!preview) return 1;
  const remaining = preview.seconds - currentTime;
  if (remaining >= PREVIEW_FADE_SECONDS) return 1;
  if (remaining <= 0) return 0;
  // Cosine ease: gentle at both ends, no audible step into or out of it.
  return 0.5 - 0.5 * Math.cos((Math.PI * remaining) / PREVIEW_FADE_SECONDS);
}

type VolumeTarget = { volume: number };

/**
 * The learner's own volume for each element whose sound a fade is lowering.
 * The player mirrors every `volumechange` into its state, and the slider
 * shows that state, so while a fade runs it must read the learner's volume
 * from here (`chosenVolume`), not the faded one off the element.
 */
const fadeBase = new WeakMap<VolumeTarget, number>();

/** The volume the learner chose: the element's own, unless a fade is lowering it. */
export function chosenVolume(media: VolumeTarget): number {
  return fadeBase.get(media) ?? media.volume;
}

/** Lowers the element's sound for where the preview is, or restores it. */
export function applyPreviewFade(
  media: VolumeTarget & { currentTime: number },
  preview: VideoPreview | undefined,
): void {
  const factor = previewFadeFactor(media.currentTime, preview);
  if (factor >= 1) {
    endPreviewFade(media);
    return;
  }
  const base = chosenVolume(media);
  fadeBase.set(media, base);
  media.volume = base * factor;
}

/** Puts the learner's volume back and ends any fade. */
export function endPreviewFade(media: VolumeTarget): void {
  const base = fadeBase.get(media);
  if (base === undefined) return;
  fadeBase.delete(media);
  media.volume = base;
}

/**
 * The learner sets a volume. During a fade it becomes the fade's new base,
 * applied on the next frame; otherwise it goes straight to the element.
 */
export function setChosenVolume(media: VolumeTarget, volume: number): void {
  if (fadeBase.has(media)) fadeBase.set(media, volume);
  else media.volume = volume;
}

import { describe, expect, it } from 'vitest';
import {
  applyPreviewFade,
  chosenVolume,
  clampToPreview,
  displayDuration,
  endPreviewFade,
  hasReachedPreviewCap,
  isPreviewEnded,
  previewFadeFactor,
  previewPlayFrom,
  setChosenVolume,
} from '../preview-cap';

const preview = { seconds: 15, fullDurationSeconds: 853 };

describe('preview cap', () => {
  it('holds a seek inside the preview, and leaves a full video alone', () => {
    expect(clampToPreview(400, preview)).toBe(15);
    expect(clampToPreview(10, preview)).toBe(10);
    expect(clampToPreview(400, undefined)).toBe(400);
  });

  it('stops at the cap', () => {
    expect(hasReachedPreviewCap(14.9, preview)).toBe(false);
    expect(hasReachedPreviewCap(15, preview)).toBe(true);
    expect(hasReachedPreviewCap(900, undefined)).toBe(false);
  });

  it('starts the preview over when Play is pressed at the cap', () => {
    expect(previewPlayFrom(15, preview)).toBe(0);
    expect(previewPlayFrom(5, preview)).toBeNull();
    expect(previewPlayFrom(15, undefined)).toBeNull();
  });

  it('shows the whole video’s length, falling back to the media’s', () => {
    expect(displayDuration(18, preview)).toBe(853);
    expect(
      displayDuration(18, { seconds: 15, fullDurationSeconds: null }),
    ).toBe(18);
    expect(displayDuration(853, undefined)).toBe(853);
  });

  it('is over only while paused at the cap', () => {
    expect(isPreviewEnded({ paused: true, currentTime: 15 }, preview)).toBe(
      true,
    );
    expect(isPreviewEnded({ paused: false, currentTime: 15 }, preview)).toBe(
      false,
    );
    expect(isPreviewEnded({ paused: true, currentTime: 3 }, preview)).toBe(
      false,
    );
    expect(isPreviewEnded({ paused: true, currentTime: 15 }, undefined)).toBe(
      false,
    );
  });
});

describe('the fade into a preview’s cap', () => {
  const cap = { seconds: 15, fullDurationSeconds: 900 };
  const media = (currentTime: number, volume = 0.8) => ({
    currentTime,
    volume,
  });

  it('plays at full volume until the last three seconds, then eases to silence at the cap', () => {
    expect(previewFadeFactor(0, cap)).toBe(1);
    expect(previewFadeFactor(12, cap)).toBe(1);
    expect(previewFadeFactor(13.5, cap)).toBeCloseTo(0.5);
    expect(previewFadeFactor(14.9, cap)).toBeLessThan(0.01);
    expect(previewFadeFactor(15, cap)).toBe(0);
    // Strictly quieter the closer it gets.
    expect(previewFadeFactor(14, cap)).toBeLessThan(previewFadeFactor(13, cap));
  });

  it('never fades a full playback', () => {
    expect(previewFadeFactor(899, undefined)).toBe(1);
  });

  it('lowers the element’s volume from the learner’s, which the player still reads', () => {
    const v = media(13.5);
    applyPreviewFade(v, cap);
    expect(v.volume).toBeCloseTo(0.4);
    // What the slider is shown: the learner's volume, not the faded one.
    expect(chosenVolume(v)).toBe(0.8);
    v.currentTime = 14.5;
    applyPreviewFade(v, cap);
    // Faded from the learner's volume, not compounded on the last frame.
    expect(v.volume).toBeCloseTo(0.8 * previewFadeFactor(14.5, cap));
  });

  it('puts the learner’s volume back on a pause, and after a seek out of the fade', () => {
    const v = media(14);
    applyPreviewFade(v, cap);
    endPreviewFade(v);
    expect(v.volume).toBe(0.8);
    expect(chosenVolume(v)).toBe(0.8);

    const w = media(14);
    applyPreviewFade(w, cap);
    w.currentTime = 2;
    applyPreviewFade(w, cap);
    expect(w.volume).toBe(0.8);
  });

  it('keeps a volume the learner sets mid-fade, applying the fade on top', () => {
    const v = media(13.5);
    applyPreviewFade(v, cap);
    setChosenVolume(v, 0.2);
    expect(chosenVolume(v)).toBe(0.2);
    applyPreviewFade(v, cap);
    expect(v.volume).toBeCloseTo(0.1);
    endPreviewFade(v);
    expect(v.volume).toBe(0.2);
  });

  it('sets a volume straight on the element when nothing is fading', () => {
    const v = media(3);
    setChosenVolume(v, 0.3);
    expect(v.volume).toBe(0.3);
  });
});

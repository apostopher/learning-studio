import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BlobNotFoundError, head, put } from '@vercel/blob';
import ffmpegPath from 'ffmpeg-static';

/**
 * The opening of a Synthesia video, cut into its own file, for a free seat on
 * a paid lesson (user, 2026-11-30).
 *
 * Synthesia serves each video as one file and cannot clip it, so handing a
 * free seat that file's URL and stopping the player at the cap left the whole
 * video one network-tab copy away. Instead the server cuts the first
 * `seconds` once with ffmpeg, stores the clip in Vercel Blob, and only ever
 * gives a free seat the clip. The captions are cut to the same length: the
 * full track is the whole lesson's script in text.
 *
 * The blob store is public (see the cover-image uploads). That is fine here:
 * the clip IS the part a free seat may watch. Pathnames are keyed on the
 * Synthesia video id, which is immutable per render, so a re-rendered video
 * gets a new id and a new clip, and a stored clip never goes stale.
 */

/** Blob prefix for preview clips. NOT in the orphan sweep's prefixes. */
export const PREVIEW_BLOB_PREFIX = 'video-previews/synthesia/';

/**
 * How long a resolved clip URL is reported valid for. The blob URL itself
 * never expires; this only bounds how long the resolved playback is cached
 * before the clip's existence is checked again.
 */
export const PREVIEW_URL_TTL_SECONDS = 60 * 60;

/** ffmpeg gets this long to cut a clip before it is killed. */
const CUT_TIMEOUT_MS = 120_000;

/** Synthesia ids are UUIDs; anything else must not reach a blob pathname. */
const SAFE_REF = /^[A-Za-z0-9_-]+$/;

export function previewPathname(
  ref: string,
  seconds: number,
  ext: 'mp4' | 'vtt' | 'json',
): string {
  if (!SAFE_REF.test(ref)) {
    throw new Error(`Refusing to build a preview path for video id "${ref}"`);
  }
  return `${PREVIEW_BLOB_PREFIX}${ref}/${seconds}s.${ext}`;
}

/** `[HH:]MM:SS.mmm` → seconds, or null when it is not a WebVTT timestamp. */
function parseVttTime(text: string): number | null {
  const match = /^(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})$/.exec(text.trim());
  if (!match) return null;
  const [, h = '0', m, s, ms] = match;
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
}

function formatVttTime(total: number): string {
  const ms = Math.round(total * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/**
 * A WebVTT track cut to its first `seconds`: cues that start inside the clip
 * are kept (ending at the cap at the latest), every later cue is dropped.
 * The header block is kept; NOTE, STYLE and REGION blocks are dropped, as
 * they are not needed to show the kept cues.
 */
export function clipVtt(vtt: string, seconds: number): string {
  const blocks = vtt
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n{2,}/);
  const [header = 'WEBVTT', ...rest] = blocks;
  const kept: string[] = [];
  for (const block of rest) {
    const lines = block.split('\n');
    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex === -1) continue;
    const [startText, afterArrow = ''] = lines[timingIndex].split('-->');
    const [endText = '', ...settings] = afterArrow.trim().split(/\s+/);
    const start = parseVttTime(startText);
    const end = parseVttTime(endText);
    if (start === null || end === null || start >= seconds) continue;
    lines[timingIndex] = [
      `${formatVttTime(start)} --> ${formatVttTime(Math.min(end, seconds))}`,
      ...settings,
    ].join(' ');
    kept.push(lines.join('\n'));
  }
  return `${[header.startsWith('WEBVTT') ? header : 'WEBVTT', ...kept].join('\n\n')}\n`;
}

/**
 * Runs ffmpeg, resolving with its stderr. Rejects on a non-zero exit unless
 * `anyExit` (a probe: `-i` with no output always exits 1).
 */
function runFfmpeg(
  args: string[],
  redact: string,
  { anyExit = false }: { anyExit?: boolean } = {},
): Promise<string> {
  const bin = ffmpegPath;
  if (!bin)
    return Promise.reject(new Error('No ffmpeg binary for this platform'));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-hide_banner', ...args], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), CUT_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      // stderr can echo the source URL, which carries Synthesia's signature.
      const log = stderr.replaceAll(redact, '<source>');
      if (code === 0 || (anyExit && signal === null)) resolve(log);
      else
        reject(
          new Error(
            `ffmpeg failed (${signal ?? `exit ${code}`}): ${log.slice(-500)}`,
          ),
        );
    });
  });
}

/**
 * Seconds of playable video in a cut clip, read from ffmpeg's own report of
 * the file. Null when it holds no video stream or no duration.
 */
export function clipDurationFromProbe(stderr: string): number | null {
  if (!/Stream #\d+:\d+.*: Video:/.test(stderr)) return null;
  const match = /Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(stderr);
  if (!match) return null;
  const total =
    Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  return total > 0 ? total : null;
}

/**
 * The first `seconds` of the video at `sourceUrl`, as an MP4. Stream copy (no
 * re-encode), so it takes seconds and ffmpeg reads only the opening of the
 * file. A copy cuts on packet boundaries, so the clip may run a fraction past
 * the cap; the player stops at the cap exactly.
 *
 * The clip is probed before it is returned: ffmpeg exits 0 even when its
 * input breaks off (seen 2026-11-30 with a server that refused byte ranges:
 * a 261-byte file with no streams). A clip is stored for good, so an empty
 * one would leave that lesson's preview dead until someone deleted it.
 */
export async function cutVideoOpening(
  sourceUrl: string,
  seconds: number,
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'preview-'));
  const out = join(dir, 'clip.mp4');
  try {
    await runFfmpeg(
      [
        '-loglevel',
        'error',
        // Exit non-zero on a read or decode error instead of writing a stub.
        '-xerror',
        '-i',
        sourceUrl,
        '-t',
        String(seconds),
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
        out,
      ],
      sourceUrl,
    );
    const probe = await runFfmpeg(['-i', out], sourceUrl, { anyExit: true });
    const duration = clipDurationFromProbe(probe);
    if (duration === null) {
      throw new Error(`Cut clip has no playable video: ${probe.slice(-300)}`);
    }
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The whole video's length, read from ffmpeg's report of the source's header
 * (a few byte-range reads, not a download). Null when it cannot be read.
 */
export async function probeSourceDuration(
  sourceUrl: string,
): Promise<number | null> {
  const report = await runFfmpeg(['-i', sourceUrl], sourceUrl, {
    anyExit: true,
  });
  return clipDurationFromProbe(report);
}

export type PreviewDeps = {
  cut: typeof cutVideoOpening;
  probe: typeof probeSourceDuration;
  /** The stored blob's URL, or null when there is none. */
  find: (pathname: string) => Promise<string | null>;
  store: (
    pathname: string,
    body: Buffer | string,
    contentType: string,
  ) => Promise<string>;
  fetchImpl: typeof fetch;
};

const defaultDeps: PreviewDeps = {
  cut: cutVideoOpening,
  probe: probeSourceDuration,
  find: async (pathname) => {
    try {
      return (await head(pathname)).url;
    } catch (error) {
      if (error instanceof BlobNotFoundError) return null;
      throw error;
    }
  },
  store: async (pathname, body, contentType) =>
    (
      await put(pathname, body, {
        access: 'public',
        contentType,
        addRandomSuffix: false,
        // Two free seats opening the same lesson at once both cut it; the
        // clips are identical, so the second write simply wins.
        allowOverwrite: true,
      })
    ).url,
  fetchImpl: fetch,
};

async function previewCaptions(
  ref: string,
  captionsUrl: string,
  seconds: number,
  deps: PreviewDeps,
): Promise<string | null> {
  const pathname = previewPathname(ref, seconds, 'vtt');
  const existing = await deps.find(pathname);
  if (existing) return existing;
  const res = await deps.fetchImpl(captionsUrl);
  if (!res.ok) throw new Error(`Captions fetch failed (${res.status})`);
  return deps.store(
    pathname,
    clipVtt(await res.text(), seconds),
    'text/vtt; charset=utf-8',
  );
}

/**
 * The whole video's length, so the player's bar can show all of it with the
 * held-back rest in red (user, 2026-11-30). Read from the source once and
 * stored beside the clip (`15s.json`), so later viewers pay nothing for it;
 * clips cut before this existed get theirs on their next play.
 * Best-effort: null plays the preview with the bar at its own length.
 */
async function previewFullDuration(
  ref: string,
  sourceUrl: string,
  seconds: number,
  deps: PreviewDeps,
): Promise<number | null> {
  try {
    const pathname = previewPathname(ref, seconds, 'json');
    const existing = await deps.find(pathname);
    if (existing) {
      const res = await deps.fetchImpl(existing);
      if (res.ok) {
        const stored: unknown = await res.json();
        const value =
          typeof stored === 'object' && stored !== null
            ? (stored as { fullDurationSeconds?: unknown }).fullDurationSeconds
            : undefined;
        if (typeof value === 'number' && value > 0) return value;
      }
    }
    const probed = await deps.probe(sourceUrl);
    if (probed === null) return null;
    await deps.store(
      pathname,
      JSON.stringify({ fullDurationSeconds: probed }),
      'application/json',
    );
    return probed;
  } catch (error) {
    console.error(`Preview duration failed for Synthesia ${ref}:`, error);
    return null;
  }
}

/**
 * The clip (cut and stored on first use) and its cut captions. Throws when
 * the clip cannot be made: the caller must refuse playback rather than fall
 * back to the full file. Captions are best-effort, as everywhere else: a
 * failure there plays the clip uncaptioned.
 */
export async function ensureSynthesiaPreview(
  {
    ref,
    sourceUrl,
    captionsUrl,
    seconds,
  }: {
    ref: string;
    sourceUrl: string;
    captionsUrl: string | null;
    seconds: number;
  },
  deps: PreviewDeps = defaultDeps,
): Promise<{
  url: string;
  captionsVtt: string | null;
  fullDurationSeconds: number | null;
}> {
  const pathname = previewPathname(ref, seconds, 'mp4');
  const url =
    (await deps.find(pathname)) ??
    (await deps.store(
      pathname,
      await deps.cut(sourceUrl, seconds),
      'video/mp4',
    ));

  const [captionsVtt, fullDurationSeconds] = await Promise.all([
    captionsUrl
      ? previewCaptions(ref, captionsUrl, seconds, deps).catch(
          (error: unknown) => {
            console.error(
              `Preview captions failed for Synthesia ${ref}:`,
              error,
            );
            return null;
          },
        )
      : null,
    previewFullDuration(ref, sourceUrl, seconds, deps),
  ]);
  return { url, captionsVtt, fullDurationSeconds };
}

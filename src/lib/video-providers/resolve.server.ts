import Mux from '@mux/mux-node';
import {
  getVideoDetails,
  getVideoExpiry,
  SynthesiaRequestError,
} from '../../integrations/synthesia/videos';
import { isVideoAvailable, isVideoNotReady } from '../../types';
import { isAuthRejectionStatus, PlaybackError } from './errors';
import { muxCredentialSchema } from './mux';
import { checkMuxApiToken } from './mux-api.server';
import { captionsVttUrl, type MuxCaptionsLookup } from './mux-captions';
import { synthesiaCredentialSchema } from './synthesia';
import {
  ensureSynthesiaPreview,
  PREVIEW_URL_TTL_SECONDS,
} from './synthesia-preview.server';
import type { ProviderId } from './types';

export interface Playback {
  status: 'ready';
  url: string;
  kind: 'hls' | 'file';
  /**
   * Seconds the `url` stays valid for, measured from when this was resolved —
   * a TTL, not a timestamp. `null` when the provider gives no expiry.
   *
   * Deliberately relative: it was previously an absolute epoch second for Mux
   * and seconds-remaining for Synthesia under the same name and type, and a
   * relative value is also immune to client clock skew (the consumer pairs it
   * with the time it received the response).
   */
  expiresInSeconds: number | null;
  /** Poster frame, or null when the provider has none. */
  poster: string | null;
  /**
   * Subtitle track, or null when the provider has none configured.
   *
   * Null is a real answer, not a placeholder: the caller must surface the
   * absence rather than render an uncaptioned player as if it were complete.
   */
  captions: { vtt: string } | null;
  /**
   * Set (to `true`) only on a Mux result whose captions are still being
   * generated, so the learner cache can expire within a minute and pick
   * them up — see `playbackCacheTtl`. Absent otherwise.
   */
  captionsPending?: true;
  /**
   * Set when only the opening of the video may play (a free seat on a paid
   * lesson). `seconds` is the cap; `fullDurationSeconds` is the whole video's
   * length, so the player can show what is held back, or null when it could
   * not be read (the player then shows the preview's own length).
   *
   * On Mux the cap is enforced by the stream itself: the token carries an
   * `asset_end_time` claim, so the manifest holds nothing past it. On
   * Synthesia `url` is a clip of the opening cut by the server
   * (`synthesia-preview.server.ts`), and `captions` is cut to match: the full
   * file's URL never reaches a preview.
   */
  preview?: { seconds: number; fullDurationSeconds: number | null };
}

/** A video the provider holds but cannot serve yet. */
export interface PlaybackPending {
  status: 'rendering' | 'failed';
}

export type PlaybackResult = Playback | PlaybackPending;

const MUX_TTL_SECONDS = 60 * 60; // 1h signed playback token

const mux = new Mux();

/**
 * The whole video's length, read from its unclipped HLS manifest: the master
 * playlist names the renditions, and the first rendition's `#EXTINF` segment
 * durations sum to the video's length.
 *
 * Server-side only: the unclipped token it signs never leaves this function,
 * so a preview viewer is never handed a URL to the rest of the video. Null on
 * any failure — the length is for display, and the preview plays without it.
 */
async function readMuxFullDuration(
  ref: string,
  keyId: string,
  privateKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<number | null> {
  try {
    const token = await mux.jwt.signPlaybackId(ref, {
      keyId,
      keySecret: privateKey,
      expiration: '60s',
      type: 'video',
    });
    const masterUrl = `https://stream.mux.com/${ref}.m3u8?token=${token}`;
    const master = await fetchImpl(masterUrl);
    if (!master.ok) return null;
    const rendition = (await master.text())
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line !== '' && !line.startsWith('#'));
    if (!rendition) return null;
    const media = await fetchImpl(new URL(rendition, masterUrl));
    if (!media.ok) return null;
    return sumExtinf(await media.text());
  } catch (error) {
    console.error(`Mux duration lookup failed for ${ref}:`, error);
    return null;
  }
}

/** Sum of a media playlist's `#EXTINF:<seconds>,` lines, or null if none. */
export function sumExtinf(playlist: string): number | null {
  let total = 0;
  let found = false;
  for (const match of playlist.matchAll(/^#EXTINF:([\d.]+)/gm)) {
    total += Number(match[1]);
    found = true;
  }
  return found && Number.isFinite(total)
    ? Math.round(total * 1000) / 1000
    : null;
}

export async function resolvePlayback(
  provider: ProviderId,
  ref: string,
  creds: unknown,
  options: {
    muxCaptions?: (
      playbackId: string,
      creds: unknown,
    ) => Promise<MuxCaptionsLookup>;
    /** Play only the first this-many seconds (see `Playback.preview`). */
    previewSeconds?: number;
    /** For tests: the manifest reads behind `fullDurationSeconds`. */
    fetchImpl?: typeof fetch;
  } = {},
): Promise<PlaybackResult> {
  const { previewSeconds } = options;
  if (provider === 'mux') {
    const { keyId, privateKey } = muxCredentialSchema.parse(creds);
    let token: string;
    try {
      token = await mux.jwt.signPlaybackId(ref, {
        keyId,
        keySecret: privateKey,
        expiration: `${MUX_TTL_SECONDS}s`,
        type: 'video',
        // Mux instant clipping: with a signed playback id the clip must be a
        // claim, and the token overrides any URL parameter, so the viewer
        // cannot widen it. Segment-accurate, so the stream may run a few
        // seconds past the cap; the player stops at the cap exactly.
        ...(previewSeconds === undefined
          ? {}
          : { params: { asset_end_time: String(previewSeconds) } }),
      });
    } catch (error) {
      // Signing is local, so this only fails when the stored key itself is
      // unusable (malformed or truncated) — the admin must replace it.
      //
      // NOTE: a *revoked but well-formed* Mux key signs perfectly happily here.
      // Mux only rejects the JWT when the browser fetches the manifest, so that
      // case is detected client-side: the player reports the manifest refusal
      // through `onPlaybackFailed`, which reaches the admin preview.
      throw new PlaybackError(
        'PROVIDER_AUTH_REJECTED',
        'The stored Mux signing key could not be used to sign playback.',
        { cause: error },
      );
    }
    // image.mux.com validates a `t` (thumbnail) audience claim, not the `v`
    // (video) one the stream URL above carries — a video-audience token 403s
    // there. Signed separately, and best-effort: the video token above
    // already proved the key itself is usable, so if this second, independent
    // signing call fails for some other reason, a missing poster shouldn't
    // take playback down with it — `poster: null` is the honest fallback.
    let posterToken: string | null = null;
    try {
      posterToken = await mux.jwt.signPlaybackId(ref, {
        keyId,
        keySecret: privateKey,
        expiration: `${MUX_TTL_SECONDS}s`,
        type: 'thumbnail',
      });
    } catch {
      posterToken = null;
    }

    // Captions are best-effort: a lookup failure (DB, Mux) must never take
    // the video itself down — it plays uncaptioned and CC states why.
    let captionsLookup: MuxCaptionsLookup = null;
    if (options.muxCaptions) {
      try {
        captionsLookup = await options.muxCaptions(ref, creds);
      } catch (error) {
        console.error(`Mux captions lookup failed for ${ref}:`, error);
      }
    }

    return {
      status: 'ready',
      url: `https://stream.mux.com/${ref}.m3u8?token=${token}`,
      kind: 'hls',
      // The JWT we just minted is valid for exactly this long.
      expiresInSeconds: MUX_TTL_SECONDS,
      poster: posterToken
        ? `https://image.mux.com/${ref}/thumbnail.jpg?token=${posterToken}`
        : null,
      // Mux auto-generated captions (see `#/db/video-captions`). Signed
      // playback: the text track takes the same video token as the stream.
      captions:
        captionsLookup?.status === 'ready'
          ? { vtt: captionsVttUrl(ref, captionsLookup.trackId, token) }
          : null,
      ...(captionsLookup?.status === 'pending'
        ? { captionsPending: true as const }
        : {}),
      ...(previewSeconds === undefined
        ? {}
        : {
            preview: {
              seconds: previewSeconds,
              fullDurationSeconds: await readMuxFullDuration(
                ref,
                keyId,
                privateKey,
                options.fetchImpl,
              ),
            },
          }),
    };
  }

  // synthesia
  const { apiKey } = synthesiaCredentialSchema.parse(creds);
  let details: Awaited<ReturnType<typeof getVideoDetails>>;
  try {
    details = await getVideoDetails(ref, apiKey);
  } catch (error) {
    throw classifySynthesiaFailure(error);
  }
  if (isVideoNotReady(details)) {
    return {
      status: details.status === 'in_progress' ? 'rendering' : 'failed',
    };
  }
  if (!isVideoAvailable(details) || !details.download) {
    throw new PlaybackError('VIDEO_NOT_AVAILABLE', 'VIDEO_NOT_AVAILABLE');
  }
  // getVideoExpiry already returns seconds-remaining. Clamp: a pre-signed URL
  // that is already past its Expires would otherwise report a negative TTL,
  // which the field's name promises it never is.
  if (previewSeconds !== undefined) {
    let clip: Awaited<ReturnType<typeof ensureSynthesiaPreview>>;
    try {
      clip = await ensureSynthesiaPreview({
        ref,
        sourceUrl: details.download,
        captionsUrl: details.captions?.vtt ?? null,
        seconds: previewSeconds,
      });
    } catch (error) {
      // Refuse rather than fall back to `details.download`: that would hand
      // a free seat the whole video. Transient (ffmpeg, Blob), so retryable.
      console.error(`Synthesia preview clip failed for ${ref}:`, error);
      throw new PlaybackError(
        'PROVIDER_UNAVAILABLE',
        'The preview clip could not be prepared.',
        { cause: error },
      );
    }
    return {
      status: 'ready',
      url: clip.url,
      kind: 'file',
      expiresInSeconds: PREVIEW_URL_TTL_SECONDS,
      poster: details.thumbnail.image ?? null,
      captions: clip.captionsVtt ? { vtt: clip.captionsVtt } : null,
      preview: {
        seconds: previewSeconds,
        fullDurationSeconds: clip.fullDurationSeconds,
      },
    };
  }
  const remaining = getVideoExpiry(details.download);
  return {
    status: 'ready',
    url: details.download,
    kind: details.download.endsWith('.m3u8') ? 'hls' : 'file',
    expiresInSeconds: remaining === null ? null : Math.max(0, remaining),
    poster: details.thumbnail.image ?? null,
    // `captions` may be absent outright, not just null-valued — see the field's
    // note in types.ts. Absent means no subtitles, which is what null encodes.
    captions: details.captions?.vtt ? { vtt: details.captions.vtt } : null,
  };
}

/** Turns a Synthesia API failure into the coded error the admin UI branches on. */
function classifySynthesiaFailure(error: unknown): PlaybackError {
  if (!(error instanceof SynthesiaRequestError)) {
    // A response we could not parse is NOT an outage. `getVideoDetails` only
    // throws SynthesiaRequestError for a non-OK status, so everything else
    // reaching here — a ZodError above all — means Synthesia answered and we
    // failed to understand it. Calling that "could not reach" sends whoever
    // is debugging to check the network instead of the schema.
    const reachedButUnreadable = !(
      error instanceof TypeError || error instanceof DOMException
    );
    return reachedButUnreadable
      ? new PlaybackError(
          'PROVIDER_RESPONSE_UNRECOGNISED',
          'Synthesia responded in a format this app does not recognise.',
          { cause: error },
        )
      : new PlaybackError(
          'PROVIDER_UNAVAILABLE',
          'Could not reach Synthesia.',
          { cause: error },
        );
  }
  if (isAuthRejectionStatus(error.status)) {
    return new PlaybackError(
      'PROVIDER_AUTH_REJECTED',
      `Synthesia refused the stored API key (${error.status}).`,
      { cause: error },
    );
  }
  if (error.status === 404) {
    return new PlaybackError(
      'VIDEO_NOT_AVAILABLE',
      'Synthesia has no video with that ID.',
      { cause: error },
    );
  }
  return new PlaybackError(
    'PROVIDER_UNAVAILABLE',
    `Synthesia returned ${error.status}.`,
    { cause: error },
  );
}

export async function validateCredentials(
  provider: ProviderId,
  creds: unknown,
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (provider === 'mux') {
      const parsed = muxCredentialSchema.safeParse(creds);
      if (!parsed.success) {
        return {
          ok: false,
          error: parsed.error.issues[0]?.message ?? 'Invalid Mux credentials',
        };
      }
      const { keyId, privateKey, apiTokenId, apiTokenSecret } = parsed.data;
      // Structural check: the key must sign. Full validity confirmed on play.
      await mux.jwt.signPlaybackId('validation', {
        keyId,
        keySecret: privateKey,
        expiration: '30s',
        type: 'video',
      });
      if (apiTokenId !== undefined && apiTokenSecret !== undefined) {
        const tokenError = await checkMuxApiToken(apiTokenId, apiTokenSecret);
        if (tokenError) return { ok: false, error: tokenError };
      }
      return { ok: true };
    }
    const { apiKey } = synthesiaCredentialSchema.parse(creds);
    const res = await fetch('https://api.synthesia.io/v2/videos?limit=1', {
      headers: { Accept: 'application/json', Authorization: apiKey },
      cache: 'no-store',
    });
    return res.ok
      ? { ok: true }
      : { ok: false, error: `Synthesia returned ${res.status}` };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

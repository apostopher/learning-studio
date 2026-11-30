import { describe, expect, it, vi } from 'vitest';

vi.mock('@vercel/blob', () => ({
  BlobNotFoundError: class extends Error {},
  head: vi.fn(),
  put: vi.fn(),
}));
vi.mock('ffmpeg-static', () => ({ default: '/bin/ffmpeg' }));

import {
  clipDurationFromProbe,
  clipVtt,
  ensureSynthesiaPreview,
  type PreviewDeps,
  previewPathname,
} from './synthesia-preview.server';

const VTT = `WEBVTT

1
00:00:01.000 --> 00:00:04.000
Welcome to the lesson.

2
00:00:13.500 --> 00:00:17.250 align:start
This line crosses the cap.

3
00:00:15.000 --> 00:00:20.000
After the preview.

4
01:02:03.000 --> 01:02:05.000
The end.
`;

describe('clipVtt', () => {
  it('keeps cues that start inside the clip, ending them at the cap', () => {
    expect(clipVtt(VTT, 15)).toBe(`WEBVTT

1
00:00:01.000 --> 00:00:04.000
Welcome to the lesson.

2
00:00:13.500 --> 00:00:15.000 align:start
This line crosses the cap.
`);
  });

  it('reads MM:SS timestamps and CRLF line endings', () => {
    const out = clipVtt(
      'WEBVTT\r\n\r\n00:02.000 --> 00:03.000\r\nHi\r\n\r\n00:20.000 --> 00:21.000\r\nLater\r\n',
      15,
    );
    expect(out).toBe('WEBVTT\n\n00:00:02.000 --> 00:00:03.000\nHi\n');
  });
});

describe('previewPathname', () => {
  it('keys the clip on the video id and the cap', () => {
    expect(previewPathname('a1b2-c3', 15, 'mp4')).toBe(
      'video-previews/synthesia/a1b2-c3/15s.mp4',
    );
  });

  it('refuses an id that could escape its folder', () => {
    expect(() => previewPathname('../x', 15, 'mp4')).toThrow();
  });
});

function fakeDeps(
  stored: Record<string, string> = {},
  storedBodies: Record<string, string> = {},
) {
  const store = vi.fn(async (pathname: string, body: Buffer | string) => {
    stored[pathname] = `https://blob.example/${pathname}`;
    storedBodies[stored[pathname]] = String(body);
    return stored[pathname];
  });
  const deps = {
    cut: vi.fn(async () => Buffer.from('clip')),
    probe: vi.fn(async (): Promise<number | null> => 853.5),
    find: vi.fn(async (pathname: string) => stored[pathname] ?? null),
    store,
    // A stored length is read back from its blob URL; anything else is the
    // source's captions.
    fetchImpl: vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('.json')
        ? new Response(storedBodies[String(url)] ?? '', {
            status: storedBodies[String(url)] ? 200 : 404,
          })
        : new Response(VTT),
    ),
  } satisfies PreviewDeps;
  return deps;
}

const input = {
  ref: 'vid_1',
  sourceUrl: 'https://cdn.synthesia.io/full.mp4?sig=secret',
  captionsUrl: 'https://cdn.synthesia.io/full.vtt',
  seconds: 15,
};

describe('ensureSynthesiaPreview', () => {
  it('cuts the opening once, stores it, and stores cut captions', async () => {
    const deps = fakeDeps();
    const result = await ensureSynthesiaPreview(input, deps);

    expect(deps.cut).toHaveBeenCalledWith(input.sourceUrl, 15);
    expect(deps.store).toHaveBeenCalledWith(
      'video-previews/synthesia/vid_1/15s.mp4',
      Buffer.from('clip'),
      'video/mp4',
    );
    const vttCall = deps.store.mock.calls.find(([p]) => p.endsWith('.vtt'));
    expect(vttCall?.[1]).toBe(clipVtt(VTT, 15));
    expect(vttCall?.[1]).not.toContain('After the preview');
    expect(result).toEqual({
      url: 'https://blob.example/video-previews/synthesia/vid_1/15s.mp4',
      captionsVtt:
        'https://blob.example/video-previews/synthesia/vid_1/15s.vtt',
      fullDurationSeconds: 853.5,
    });
    // The whole video's length, read from the source and kept for next time.
    expect(deps.probe).toHaveBeenCalledWith(input.sourceUrl);
    expect(deps.store).toHaveBeenCalledWith(
      'video-previews/synthesia/vid_1/15s.json',
      JSON.stringify({ fullDurationSeconds: 853.5 }),
      'application/json',
    );
  });

  it('reuses a stored clip and its stored length without cutting or probing again', async () => {
    const deps = fakeDeps(
      {
        'video-previews/synthesia/vid_1/15s.mp4':
          'https://blob.example/old.mp4',
        'video-previews/synthesia/vid_1/15s.vtt':
          'https://blob.example/old.vtt',
        'video-previews/synthesia/vid_1/15s.json':
          'https://blob.example/old.json',
      },
      { 'https://blob.example/old.json': '{"fullDurationSeconds":120.25}' },
    );
    const result = await ensureSynthesiaPreview(input, deps);
    expect(deps.cut).not.toHaveBeenCalled();
    expect(deps.probe).not.toHaveBeenCalled();
    expect(deps.store).not.toHaveBeenCalled();
    expect(result).toEqual({
      url: 'https://blob.example/old.mp4',
      captionsVtt: 'https://blob.example/old.vtt',
      fullDurationSeconds: 120.25,
    });
  });

  it('gives a clip cut before lengths were kept its length on the next play', async () => {
    const deps = fakeDeps({
      'video-previews/synthesia/vid_1/15s.mp4': 'https://blob.example/old.mp4',
    });
    const result = await ensureSynthesiaPreview(input, deps);
    expect(deps.cut).not.toHaveBeenCalled();
    expect(result.fullDurationSeconds).toBe(853.5);
  });

  it('still plays the clip when the length cannot be read', async () => {
    const deps = fakeDeps();
    deps.probe.mockResolvedValue(null);
    const result = await ensureSynthesiaPreview(input, deps);
    expect(result.fullDurationSeconds).toBeNull();
    expect(result.url).toContain('15s.mp4');
    expect(deps.store.mock.calls.some(([p]) => p.endsWith('.json'))).toBe(
      false,
    );
  });

  it('throws when the clip cannot be cut, so nothing falls back to the full file', async () => {
    const deps = fakeDeps();
    deps.cut.mockRejectedValue(new Error('ffmpeg exit 1'));
    await expect(ensureSynthesiaPreview(input, deps)).rejects.toThrow(
      'ffmpeg exit 1',
    );
  });

  it('still returns the clip when the captions fetch fails', async () => {
    const deps = fakeDeps();
    deps.fetchImpl.mockResolvedValue(new Response('', { status: 403 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await ensureSynthesiaPreview(input, deps);
    expect(result.captionsVtt).toBeNull();
    expect(result.url).toContain('15s.mp4');
  });
});

describe('clipDurationFromProbe', () => {
  it('reads the duration of a clip with a video stream', () => {
    expect(
      clipDurationFromProbe(
        "Input #0, mov,mp4, from 'clip.mp4':\n  Duration: 00:00:15.02, start: 0.000000\n  Stream #0:0[0x1](und): Video: h264\n",
      ),
    ).toBe(15.02);
  });

  it('rejects the stub ffmpeg writes when its input breaks off', () => {
    expect(clipDurationFromProbe('  Duration: N/A, bitrate: N/A\n')).toBeNull();
  });

  it('rejects a clip with audio but no video', () => {
    expect(
      clipDurationFromProbe(
        '  Duration: 00:00:15.00, start: 0\n  Stream #0:0: Audio: aac\n',
      ),
    ).toBeNull();
  });
});

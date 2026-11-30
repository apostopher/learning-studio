// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('#/integrations/upstash/redis', () => ({
  cacheWithRedis: (_p: string, fn: unknown) => fn,
}));

import { readPageMeta, servesImage } from '#/lib/course-card.server';

const html = `<head><meta property="og:title" content="T">
<meta property="og:image" content="https://site.example/share.jpg"></head>`;

describe('readPageMeta', () => {
  it('keeps the share image only when it really serves an image', async () => {
    const ok = await readPageMeta('https://site.example/c', {
      fetchPage: async () => ({
        ok: true,
        html,
        finalUrl: 'https://site.example/c',
      }),
      servesImage: async () => true,
    });
    expect(ok).toEqual({
      ok: true,
      meta: {
        title: 'T',
        description: null,
        imageUrl: 'https://site.example/share.jpg',
        siteName: null,
      },
    });

    const broken = await readPageMeta('https://site.example/c', {
      fetchPage: async () => ({
        ok: true,
        html,
        finalUrl: 'https://site.example/c',
      }),
      servesImage: async () => false,
    });
    // A dead image is a missing image: the card falls back to the cover.
    expect(broken.ok && broken.meta.imageUrl).toBeNull();
  });

  it('reports a page it could not read, so the failure is cached too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await readPageMeta('https://site.example/c', {
      fetchPage: async () => ({ ok: false, reason: 'HTTP 503' }),
      servesImage: async () => true,
    });
    expect(result).toEqual({ ok: false });
  });
});

describe('servesImage', () => {
  const res = (status: number, type: string) =>
    new Response(null, { status, headers: { 'content-type': type } });

  it('accepts an image and refuses a page or an error', async () => {
    expect(
      await servesImage(
        'u',
        vi.fn(async () => res(200, 'image/jpeg')),
      ),
    ).toBe(true);
    expect(
      await servesImage(
        'u',
        vi.fn(async () => res(200, 'text/html')),
      ),
    ).toBe(false);
    expect(
      await servesImage(
        'u',
        vi.fn(async () => res(404, 'image/jpeg')),
      ),
    ).toBe(false);
    expect(
      await servesImage(
        'u',
        vi.fn(async () => {
          throw new Error('timeout');
        }),
      ),
    ).toBe(false);
  });

  it('asks again with GET when the server refuses HEAD', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(res(405, 'text/plain'))
      .mockResolvedValueOnce(res(200, 'image/png'));
    expect(await servesImage('u', fetchImpl)).toBe(true);
    expect(fetchImpl.mock.calls.map((c) => c[1].method)).toEqual([
      'HEAD',
      'GET',
    ]);
  });
});

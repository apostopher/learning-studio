import { cacheWithRedis } from '#/integrations/upstash/redis';
import { type PageMeta, pageMetaFromHtml } from '#/lib/course-card';
import { fetchPage } from '#/lib/news/fetch-page';

/** A page that answered: kept a day, so an edit to it shows by tomorrow. */
const READ_TTL_SECONDS = 60 * 60 * 24;
/** A page that did not: tried again within the hour, not on every preview. */
const FAILED_TTL_SECONDS = 60 * 60;

const PAGE_TIMEOUT_MS = 5_000;
const IMAGE_TIMEOUT_MS = 3_000;

/**
 * A page's sharing facts, or `{ ok: false }` when it could not be read.
 * Wrapped rather than null so a failure is cached too: `cacheWithRedis`
 * treats a null result as a miss, which would refetch a dead page, and wait
 * out its timeout, on every preview that ends.
 */
export type PageMetaResult = { ok: true; meta: PageMeta } | { ok: false };

/**
 * Whether an image URL really serves an image. A share image that 404s would
 * draw a broken picture on the card; checked here, it falls back to the
 * course's cover instead. HEAD first; a server that refuses HEAD gets a GET
 * whose body is dropped unread.
 */
export async function servesImage(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const check = async (method: 'HEAD' | 'GET') => {
    const res = await fetchImpl(url, {
      method,
      redirect: 'follow',
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
    await res.body?.cancel().catch(() => {});
    return res;
  };
  try {
    let res = await check('HEAD');
    if (res.status === 405 || res.status === 501) res = await check('GET');
    return res.ok && /^image\//i.test(res.headers.get('content-type') ?? '');
  } catch {
    return false;
  }
}

/** Reads the page and its image, uncached. Never throws. */
export async function readPageMeta(
  url: string,
  deps: {
    fetchPage: typeof fetchPage;
    servesImage: (url: string) => Promise<boolean>;
  } = { fetchPage, servesImage },
): Promise<PageMetaResult> {
  try {
    const page = await deps.fetchPage(url, { timeoutMs: PAGE_TIMEOUT_MS });
    if (!page.ok) {
      console.error(`Course home page unreadable (${url}): ${page.reason}`);
      return { ok: false };
    }
    const meta = pageMetaFromHtml(page.html, page.finalUrl);
    const imageUrl =
      meta.imageUrl && (await deps.servesImage(meta.imageUrl))
        ? meta.imageUrl
        : null;
    return { ok: true, meta: { ...meta, imageUrl } };
  } catch (error) {
    console.error(`Course home page read failed (${url}):`, error);
    return { ok: false };
  }
}

/**
 * `readPageMeta`, cached per URL. Keyed on the URL itself, so an admin
 * changing a course's home page reads the new page at once.
 */
export const readPageMetaCached = cacheWithRedis<string, PageMetaResult>(
  'course-home-page-meta',
  readPageMeta,
  (result) => (result.ok ? READ_TTL_SECONDS : FAILED_TTL_SECONDS),
  (url) => url,
);

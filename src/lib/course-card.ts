import * as cheerio from 'cheerio';
import { extractSocialMeta } from '#/lib/news/social-meta';

/**
 * The card a free seat sees when a preview ends: the course's page on the
 * organization's marketing site, drawn like a link preview on social media
 * (user, 2026-11-30). Clicking it opens that page.
 */
export type CourseCard = {
  /** The course home page, tagged `withUtmSource`. Where a click goes. */
  url: string;
  /** Who publishes the page: og:site_name, else the web address. */
  siteName: string;
  /** Never empty: the page's title, else the course's own name. */
  title: string;
  /** Null when the page gives none: the card leaves the line out. */
  description: string | null;
  /** Null when neither the page nor the course has one: a text-only card. */
  imageUrl: string | null;
};

/** What a page says about itself for sharing. Every field may be missing. */
export type PageMeta = {
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
};

const MAX_TITLE = 200;
const MAX_DESCRIPTION = 400;
const MAX_SITE_NAME = 100;

/**
 * Collapse runs of whitespace and cap the length, at a word where one is
 * near. Null for a value that is empty once trimmed: an empty tag is a
 * missing tag.
 */
export function cleanText(value: string | null, max: number): string | null {
  if (value === null) return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (text === '') return null;
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Only an absolute http(s) address can be shown or opened. */
export function httpUrlOrNull(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * The sharing facts a page publishes, each one cleaned, or null when absent.
 * Title, description and image come from the news pipeline's reader
 * (`extractSocialMeta`: Open Graph, then Twitter, then the page's own tags),
 * so the two never disagree about a page.
 */
export function pageMetaFromHtml(html: string, pageUrl: string): PageMeta {
  const social = extractSocialMeta(html, pageUrl);
  const $ = cheerio.load(html);
  const siteName =
    $('meta[property="og:site_name"]').attr('content') ??
    $('meta[name="og:site_name"]').attr('content') ??
    null;
  return {
    title: cleanText(social.title, MAX_TITLE),
    description: cleanText(social.description, MAX_DESCRIPTION),
    imageUrl: httpUrlOrNull(social.image),
    siteName: cleanText(siteName, MAX_SITE_NAME),
  };
}

/** Who sent the visitor, as the marketing site's analytics reads it. */
export const UTM_SOURCE = 'rmtpstudio';

/**
 * A link from the app to a course's home page, tagged `utm_source` so the
 * marketing site's analytics can tell the visit came from here (user,
 * 2026-11-30). Every other part of the address is kept, and a `utm_source`
 * the admin already put in the URL is left as they wrote it.
 *
 * Only for links a person follows: the server's own read of the page (its
 * sharing tags) uses the bare address, so it never counts as a visit.
 */
export function withUtmSource(url: string): string {
  const tagged = new URL(url);
  if (!tagged.searchParams.has('utm_source')) {
    tagged.searchParams.set('utm_source', UTM_SOURCE);
  }
  return tagged.toString();
}

/** `itpscanada.com` for `https://www.itpscanada.com/courses/…`. */
export function hostnameOf(url: string): string {
  return new URL(url).hostname.replace(/^www\./i, '');
}

/**
 * The card, each field falling back on its own when the page leaves it out
 * (user, 2026-11-30: "handle missing OG fields correctly"). `page` is null
 * when the page could not be read at all; the card still shows, built from
 * the course.
 *
 * - title: the page's → the course's name
 * - image: the page's (already checked to load) → the course's cover → none
 * - siteName: the page's → the web address
 * - description: the page's → left out
 */
export function buildCourseCard({
  homePageUrl,
  page,
  course,
}: {
  homePageUrl: string;
  page: PageMeta | null;
  course: { name: string; coverImageUrl: string | null };
}): CourseCard {
  return {
    url: withUtmSource(homePageUrl),
    siteName: page?.siteName ?? hostnameOf(homePageUrl),
    title: page?.title ?? course.name,
    description: page?.description ?? null,
    imageUrl: page?.imageUrl ?? httpUrlOrNull(course.coverImageUrl),
  };
}

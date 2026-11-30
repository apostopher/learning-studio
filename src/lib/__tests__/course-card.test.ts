import { describe, expect, it } from 'vitest';
import {
  buildCourseCard,
  cleanText,
  hostnameOf,
  httpUrlOrNull,
  pageMetaFromHtml,
  withUtmSource,
} from '#/lib/course-card';

const PAGE =
  'https://itpscanada.com/courses/introduction-to-uas-testing-onsite/';

// The real course page's head, as fetched 2026-11-30.
const FULL_HEAD = `<html><head>
<title>Introduction to Flight Test - UAS Course | 2 Weeks | ITPS Canada</title>
<meta name="description" content="This course provides a solid grounding in UAS technology, flight operations and the principles and techniques of UAS flight test." />
<meta property="og:title" content="Introduction to Flight Test - UAS Course | 2 Weeks | ITPS Canada" />
<meta property="og:description" content="This course provides a solid grounding in UAS technology, flight operations and the principles and techniques of UAS flight test." />
<meta property="og:site_name" content="International Test Pilots School (ITPS)" />
<meta property="og:image" content="https://itpscanada.com/app/uploads/2020/06/26.jpg" />
</head><body></body></html>`;

const course = {
  name: 'ITPS 2 Week Intro',
  coverImageUrl: 'https://blob.example/cover.webp',
};

describe('pageMetaFromHtml', () => {
  it('reads every field a fully tagged page gives', () => {
    expect(pageMetaFromHtml(FULL_HEAD, PAGE)).toEqual({
      title: 'Introduction to Flight Test - UAS Course | 2 Weeks | ITPS Canada',
      description:
        'This course provides a solid grounding in UAS technology, flight operations and the principles and techniques of UAS flight test.',
      imageUrl: 'https://itpscanada.com/app/uploads/2020/06/26.jpg',
      siteName: 'International Test Pilots School (ITPS)',
    });
  });

  it('reports each missing tag as null, never an empty string', () => {
    expect(
      pageMetaFromHtml(
        '<html><head><meta property="og:title" content="   "><meta property="og:site_name" content=""></head></html>',
        PAGE,
      ),
    ).toEqual({
      title: null,
      description: null,
      imageUrl: null,
      siteName: null,
    });
  });

  it('falls back from og to twitter to the page’s own tags', () => {
    const meta = pageMetaFromHtml(
      `<head><title> Page   title </title>
       <meta name="description" content="Plain description">
       <meta name="twitter:image" content="/img/share.png"></head>`,
      PAGE,
    );
    expect(meta.title).toBe('Page title');
    expect(meta.description).toBe('Plain description');
    // Relative to the page it was found on.
    expect(meta.imageUrl).toBe('https://itpscanada.com/img/share.png');
  });

  it('drops an image that is not a web address', () => {
    const meta = pageMetaFromHtml(
      '<head><meta property="og:image" content="data:image/png;base64,AAAA"></head>',
      PAGE,
    );
    expect(meta.imageUrl).toBeNull();
  });
});

describe('withUtmSource', () => {
  it('tags a link from the app with utm_source', () => {
    expect(withUtmSource(PAGE)).toBe(`${PAGE}?utm_source=rmtpstudio`);
  });

  it('keeps the query and fragment the address already has', () => {
    expect(withUtmSource('https://x.test/c?ref=a#apply')).toBe(
      'https://x.test/c?ref=a&utm_source=rmtpstudio#apply',
    );
  });

  it('leaves a utm_source the admin already set', () => {
    expect(withUtmSource('https://x.test/c?utm_source=newsletter')).toBe(
      'https://x.test/c?utm_source=newsletter',
    );
  });
});

describe('buildCourseCard', () => {
  it('uses the page’s own facts when it has them', () => {
    const card = buildCourseCard({
      homePageUrl: PAGE,
      page: pageMetaFromHtml(FULL_HEAD, PAGE),
      course,
    });
    expect(card).toEqual({
      url: `${PAGE}?utm_source=rmtpstudio`,
      siteName: 'International Test Pilots School (ITPS)',
      title: 'Introduction to Flight Test - UAS Course | 2 Weeks | ITPS Canada',
      description:
        'This course provides a solid grounding in UAS technology, flight operations and the principles and techniques of UAS flight test.',
      imageUrl: 'https://itpscanada.com/app/uploads/2020/06/26.jpg',
    });
  });

  it('fills each missing field on its own', () => {
    const card = buildCourseCard({
      homePageUrl: 'https://www.itpscanada.com/x',
      page: {
        title: 'Only a title',
        description: null,
        imageUrl: null,
        siteName: null,
      },
      course,
    });
    expect(card).toEqual({
      url: 'https://www.itpscanada.com/x?utm_source=rmtpstudio',
      siteName: 'itpscanada.com',
      title: 'Only a title',
      description: null,
      imageUrl: 'https://blob.example/cover.webp',
    });
  });

  it('still makes a card from the course when the page could not be read', () => {
    expect(buildCourseCard({ homePageUrl: PAGE, page: null, course })).toEqual({
      url: `${PAGE}?utm_source=rmtpstudio`,
      siteName: 'itpscanada.com',
      title: 'ITPS 2 Week Intro',
      description: null,
      imageUrl: 'https://blob.example/cover.webp',
    });
  });

  it('is text-only when neither the page nor the course has an image', () => {
    const card = buildCourseCard({
      homePageUrl: PAGE,
      page: null,
      course: { name: 'C', coverImageUrl: null },
    });
    expect(card.imageUrl).toBeNull();
  });
});

describe('text and address helpers', () => {
  it('caps long text at a word, with an ellipsis', () => {
    const out = cleanText(`${'word '.repeat(60)}end`, 40);
    expect(out?.length).toBeLessThanOrEqual(40);
    expect(out?.endsWith('…')).toBe(true);
    expect(out).not.toMatch(/ …$/);
  });

  it('accepts only http(s)', () => {
    expect(httpUrlOrNull('javascript:alert(1)')).toBeNull();
    expect(httpUrlOrNull('ftp://x.com/a')).toBeNull();
    expect(httpUrlOrNull('not a url')).toBeNull();
    expect(httpUrlOrNull('https://x.com/a')).toBe('https://x.com/a');
  });

  it('names a site by its address without www', () => {
    expect(hostnameOf('https://www.itpscanada.com/a')).toBe('itpscanada.com');
  });
});

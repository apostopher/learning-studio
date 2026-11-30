// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CourseHomePageCard } from '../parts/course-home-page-card';
import { PreviewNotice } from '../parts/preview-notice';

const full = {
  url: 'https://itpscanada.com/courses/introduction-to-uas-testing-onsite/',
  siteName: 'International Test Pilots School (ITPS)',
  title: 'Introduction to Flight Test - UAS Course | 2 Weeks | ITPS Canada',
  description: 'This course provides a solid grounding in UAS technology.',
  imageUrl: 'https://itpscanada.com/app/uploads/2020/06/26.jpg',
};

describe('CourseHomePageCard', () => {
  it('is one link to the course page, opening in a new tab, named by its text', () => {
    render(<CourseHomePageCard {...full} />);
    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe(full.url);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.textContent).toContain(full.title);
    expect(link.textContent).toContain(full.siteName);
    expect(link.textContent).toContain('(opens in a new tab)');
  });

  it('draws the share image as decoration, sending no referrer', () => {
    const { container } = render(<CourseHomePageCard {...full} />);
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe(full.imageUrl);
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('leaves out what is missing: no empty picture box, no empty line', () => {
    const { container } = render(
      <CourseHomePageCard {...full} imageUrl={null} description={null} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.course-card-description')).toBeNull();
    expect(
      container.querySelector('.course-card')?.getAttribute('data-has-image'),
    ).toBe('false');
  });
});

describe('PreviewNotice', () => {
  it('shows the card under its reason, and only clicks on the card are caught', () => {
    render(
      <PreviewNotice seconds={15} card={<CourseHomePageCard {...full} />} />,
    );
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('Preview ended');
    expect(status.className).toContain('pointer-events-none');
    expect(
      screen.getByRole('link').closest('.pointer-events-auto'),
    ).not.toBeNull();
  });

  it('is the notice alone when the course has no card', () => {
    render(<PreviewNotice seconds={15} />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});

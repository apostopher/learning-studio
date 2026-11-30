// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const useMyLevelMock = vi.fn();
const mutateMock = vi.fn();
vi.mock('#/data-hooks/use-my-level', () => ({
  useMyLevel: (courseSlug: string) => useMyLevelMock(courseSlug),
  useAcknowledgeLevelChange: () => ({ mutate: mutateMock }),
}));

const useMyOfferingMock = vi.fn();
vi.mock('#/data-hooks/use-my-offering', () => ({
  useMyOffering: (courseSlug: string) => useMyOfferingMock(courseSlug),
}));

import { CourseLevelBannerForCourse } from '../course-level-banner-for-course';

beforeEach(() => {
  vi.clearAllMocks();
  useMyOfferingMock.mockReturnValue({
    data: { startsOn: null, plan: 'paid', enrollUrl: null },
  });
});

describe('CourseLevelBannerForCourse', () => {
  it('renders the bare (aria-hidden) bar when there is no pending change', () => {
    useMyLevelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
    });
    const { container } = render(
      <CourseLevelBannerForCourse courseSlug="c-1" />,
    );
    const bar = container.querySelector('.alert-bar');
    expect(bar?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('renders the earned-promotion banner and dismisses it with the row id', () => {
    useMyLevelMock.mockReturnValue({
      data: {
        level: 'intermediate',
        pendingChange: {
          id: 9,
          level: 'intermediate',
          message: null,
          source: 'earned',
        },
      },
    });
    render(<CourseLevelBannerForCourse courseSlug="c-1" />);

    const banner = screen.getByRole('status');
    expect(banner.textContent).toContain('You’ve reached Intermediate');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(mutateMock).toHaveBeenCalledWith(9);
  });

  it('renders the admin-change banner with the message', () => {
    useMyLevelMock.mockReturnValue({
      data: {
        level: 'advanced',
        pendingChange: {
          id: 11,
          level: 'advanced',
          message: 'Nice flying at the fly-in.',
          source: 'admin',
        },
      },
    });
    render(<CourseLevelBannerForCourse courseSlug="c-1" />);

    const banner = screen.getByRole('status');
    expect(banner.textContent).toContain('changed to Advanced');
    expect(banner.textContent).toContain('Nice flying at the fly-in.');
  });

  it('offers a free plan the course home page to enroll at, in a new tab', () => {
    useMyLevelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
    });
    useMyOfferingMock.mockReturnValue({
      data: {
        startsOn: null,
        plan: 'free',
        enrollUrl: 'https://itpscanada.com/courses/uas/',
      },
    });
    render(<CourseLevelBannerForCourse courseSlug="c-1" />);

    expect(useMyOfferingMock).toHaveBeenCalledWith('c-1');
    expect(screen.getByRole('status').textContent).toContain(
      'To access this full course, enroll.',
    );
    const link = screen.getByRole('link', { name: /Enroll/ });
    expect(link.getAttribute('href')).toBe(
      'https://itpscanada.com/courses/uas/',
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('names who to contact, with no dead button, when the course has no home page', () => {
    useMyLevelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
    });
    useMyOfferingMock.mockReturnValue({
      data: { startsOn: null, plan: 'free', enrollUrl: null },
    });
    render(<CourseLevelBannerForCourse courseSlug="c-1" />);

    expect(screen.getByRole('status').textContent).toContain(
      'Contact ITPS to access this full course.',
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows a pending level change ahead of the enroll offer', () => {
    useMyLevelMock.mockReturnValue({
      data: {
        level: 'intermediate',
        pendingChange: {
          id: 9,
          level: 'intermediate',
          message: null,
          source: 'earned',
        },
      },
    });
    useMyOfferingMock.mockReturnValue({
      data: { startsOn: null, plan: 'free', enrollUrl: 'https://x.test/' },
    });
    render(<CourseLevelBannerForCourse courseSlug="c-1" />);

    expect(screen.getByRole('status').textContent).toContain('reached');
    expect(screen.queryByRole('link', { name: /Enroll/ })).toBeNull();
  });
});

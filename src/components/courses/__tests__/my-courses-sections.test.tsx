// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MyCourse } from '#/data-hooks/use-my-courses';

// Each card is its own unit (course-card.test.tsx); here only which section
// it lands in matters.
vi.mock('../course-card', () => ({
  CourseCard: ({ course }: { course: MyCourse }) => <span>{course.name}</span>,
}));

import { MyCoursesSections } from '../my-courses-sections';

const card = (id: number, name: string, access: MyCourse['access']) =>
  ({
    id,
    name,
    slug: `c-${id}`,
    imageUrlAvif: null,
    imageUrlWebp: null,
    percent: 0,
    resume: { kind: 'none' },
    access,
  }) satisfies MyCourse;

const section = (name: string) => screen.getByRole('region', { name });

describe('MyCoursesSections', () => {
  it('puts paid and authored courses under Your courses, free ones under Explore courses', () => {
    render(
      <MyCoursesSections
        courses={[
          card(1, 'Paid course', 'paid'),
          card(2, 'Free course', 'free'),
          card(3, 'Authored course', 'author'),
        ]}
      />,
    );
    const yours = within(section('Your courses'));
    expect(yours.getByText('Paid course')).toBeTruthy();
    expect(yours.getByText('Authored course')).toBeTruthy();
    expect(yours.queryByText('Free course')).toBeNull();
    const explore = within(section('Explore courses'));
    expect(explore.getByText('Free course')).toBeTruthy();
    expect(explore.queryByText('Paid course')).toBeNull();
  });

  it('leaves out Your courses for a student with no paid seat', () => {
    render(<MyCoursesSections courses={[card(2, 'Free course', 'free')]} />);
    expect(screen.queryByRole('region', { name: 'Your courses' })).toBeNull();
    expect(section('Explore courses')).toBeTruthy();
  });

  it('leaves out Explore courses when there is nothing to explore', () => {
    render(<MyCoursesSections courses={[card(1, 'Paid course', 'paid')]} />);
    expect(
      screen.queryByRole('region', { name: 'Explore courses' }),
    ).toBeNull();
  });
});

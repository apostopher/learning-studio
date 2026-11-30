// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import type { UseFormRegisterReturn } from 'react-hook-form';
import { describe, expect, it, vi } from 'vitest';
import { CreateCourseForm } from '../create-course-form';

const reg = <N extends string>(name: N) =>
  ({
    name,
    onChange: vi.fn(),
    onBlur: vi.fn(),
    ref: vi.fn(),
  }) as unknown as UseFormRegisterReturn<N>;

const renderForm = (errors: { homePageUrl?: string } = {}) =>
  render(
    <CreateCourseForm
      onSubmit={vi.fn()}
      registerName={reg('name')}
      registerDescription={reg('description')}
      registerHomePageUrl={reg('homePageUrl')}
      imageField={null}
      errors={errors}
      isPending={false}
      onCancel={vi.fn()}
    />,
  );

describe('CreateCourseForm — course home page', () => {
  it('offers an optional URL field, described as the marketing-site page', () => {
    renderForm();
    const input = screen.getByLabelText(/Course home page/);
    expect(input.getAttribute('type')).toBe('url');
    expect(input.getAttribute('name')).toBe('homePageUrl');
    expect(input.getAttribute('aria-describedby')).toBe(
      'course-home-page-url-hint',
    );
    expect(
      screen.getByText('The course’s page on your marketing site.'),
    ).toBeDefined();
  });

  it('shows its error and ties it to the field', () => {
    renderForm({
      homePageUrl: 'Enter a full web address, starting with https://',
    });
    const input = screen.getByLabelText(/Course home page/);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toContain(
      'course-home-page-url-error',
    );
    expect(screen.getByRole('alert').textContent).toBe(
      'Enter a full web address, starting with https://',
    );
  });
});

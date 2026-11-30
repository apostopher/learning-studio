// @vitest-environment jsdom
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { Atom } from 'jotai';
import { atom, createStore, Provider } from 'jotai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The container now uses useEffect (the debrief refresh timer). Without this
// shim `react` imported from src resolves to a different instance than the one
// react-dom loads and the hook dispatcher is null.
vi.mock('react', async () => {
  const { createRequire } = await import('node:module');
  const cjs = createRequire(import.meta.url)('react');
  return { ...cjs, default: cjs };
});

type DetailsResult = {
  data: unknown;
  isLoading: boolean;
  isError: boolean;
};

const detailsAtom = atom<DetailsResult>({
  data: undefined,
  isLoading: true,
  isError: false,
});

vi.mock('../../../hooks/data/use-course-details', () => ({
  useCourseDetails: vi.fn(),
  courseDetailsAtomFamily: (() => detailsAtom) as (
    slug: string,
  ) => Atom<DetailsResult>,
}));

// A vi.fn() (not a static object) so individual tests can stand up a
// per-user progress payload and prove the wrapper actually threads it into
// the rendered rows, not just into unread state.
const progressMock = vi.fn<() => { data: unknown }>(() => ({
  data: undefined,
}));
vi.mock('../../../data-hooks/use-course-progress-summary', () => ({
  useCourseProgressSummary: () => progressMock(),
}));

// Defaults to a settled 'basic' level with no pending change, so every test
// that does not care about levels still exercises filterCourseToLevel (with
// fixture lessons tagged `['basic']`, i.e. visible at that level) rather
// than accidentally short-circuiting on a still-loading level query.
const levelMock = vi.fn<() => { data: unknown; isError: boolean }>(() => ({
  data: { level: 'basic', pendingChange: null },
  isError: false,
}));
vi.mock('../../../data-hooks/use-my-level', () => ({
  useMyLevel: () => levelMock(),
}));

const offeringMock = vi.fn<() => { data: unknown }>(() => ({
  data: { startsOn: null },
}));
vi.mock('../../../data-hooks/use-my-offering', () => ({
  useMyOffering: () => offeringMock(),
}));

import { CourseSidebarWrapper } from '../course-sidebar-wrapper';

const fakeCourse = {
  id: 1,
  slug: '3d-airmanship',
  name: '3D Airmanship',
  modules: [
    {
      id: 1,
      slug: 'fundamentals',
      name: 'Fundamentals',
      lessons: [
        {
          slug: 'pitch',
          name: 'Pitch',
          hasVideo: false,
          isAvailable: true,
          levels: ['basic'],
        },
      ],
    },
    {
      id: 2,
      slug: 'intermediate',
      name: 'Intermediate',
      lessons: [
        { slug: 'yaw', name: 'Yaw', hasVideo: false, levels: ['basic'] },
        { slug: 'roll', name: 'Roll', hasVideo: false, levels: ['basic'] },
      ],
    },
  ],
};

const gatedCourse = {
  id: 1,
  slug: '3d-airmanship',
  name: '3D Airmanship',
  modules: [
    {
      id: 1,
      slug: 'fundamentals',
      name: 'Fundamentals',
      dependsOn: [],
      lessons: [
        {
          id: 1,
          slug: 'pitch',
          name: 'Pitch',
          hasVideo: true,
          isAvailable: true,
          needsVideoWatch: true,
          dependsOn: [],
          levels: ['basic'],
        },
      ],
    },
    {
      id: 2,
      slug: 'intermediate',
      name: 'Intermediate',
      dependsOn: [],
      lessons: [
        {
          id: 2,
          slug: 'yaw',
          name: 'Yaw',
          hasVideo: true,
          isAvailable: true,
          needsVideoWatch: true,
          dependsOn: [],
          levels: ['basic'],
        },
        {
          id: 3,
          slug: 'roll',
          name: 'Roll',
          hasVideo: true,
          isAvailable: true,
          needsVideoWatch: true,
          dependsOn: [{ lessonSlug: 'yaw', moduleSlug: 'intermediate' }],
          levels: ['basic'],
        },
      ],
    },
  ],
};

const leveledCourse = {
  id: 1,
  slug: '3d-airmanship',
  name: '3D Airmanship',
  modules: [
    {
      id: 1,
      slug: 'fundamentals',
      name: 'Fundamentals',
      lessons: [
        {
          slug: 'pitch',
          name: 'Pitch',
          hasVideo: false,
          isAvailable: true,
          levels: ['basic'],
        },
      ],
    },
    {
      id: 2,
      slug: 'advanced-only',
      name: 'Advanced Only',
      lessons: [
        {
          slug: 'vortex',
          name: 'Vortex Recovery',
          hasVideo: false,
          isAvailable: true,
          levels: ['advanced'],
        },
      ],
    },
  ],
};

async function renderAt(
  path: string,
  details: DetailsResult,
  courseSlug = '3d-airmanship',
) {
  const store = createStore();
  store.set(detailsAtom, details);

  const rootRoute = createRootRoute({
    component: () => <Outlet />,
  });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <CourseSidebarWrapper courseSlug={courseSlug} />,
  });
  const lessonRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/course/$courseSlug/modules/$moduleSlug/lessons/$lessonSlug',
    component: () => <CourseSidebarWrapper courseSlug={courseSlug} />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute, lessonRoute]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const result = render(
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>,
  );
  await waitFor(() => {
    expect(router.state.isLoading).toBe(false);
  });
  return result;
}

describe('CourseSidebarWrapper', () => {
  beforeEach(() => {
    offeringMock.mockReturnValue({ data: { startsOn: null } });
    progressMock.mockReturnValue({ data: undefined });
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
  });

  it('renders the skeleton while loading', async () => {
    const { container } = await renderAt('/', {
      data: undefined,
      isLoading: true,
      isError: false,
    });
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('renders the error when the query errors', async () => {
    await renderAt('/', {
      data: undefined,
      isLoading: false,
      isError: true,
    });
    expect(screen.getByRole('alert')).toBeDefined();
  });

  it('renders the error when data resolves to null', async () => {
    await renderAt('/', {
      data: null,
      isLoading: false,
      isError: false,
    });
    expect(screen.getByRole('alert')).toBeDefined();
  });

  it('renders header + modules when ready and marks the active lesson from the URL', async () => {
    await renderAt('/course/3d-airmanship/modules/intermediate/lessons/yaw', {
      data: fakeCourse,
      isLoading: false,
      isError: false,
    });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
      '3D Airmanship',
    );
    expect(screen.getByText('2 modules · 3 lessons')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /Intermediate/ }));
    await waitFor(() => {
      const yawLink = screen.getByRole('link', { name: /Yaw/ });
      expect(yawLink.getAttribute('aria-current')).toBe('page');
    });
  });

  it('shows a visible lock reason on a row whose prerequisite is unwatched, computed from the course payload and progress summary already fetched', async () => {
    progressMock.mockReturnValue({
      data: {
        lessons: [
          { lessonId: 2, watched: false, done: false, outstanding: [] },
          { lessonId: 3, watched: false, done: false, outstanding: [] },
        ],
        modules: [],
      },
    });
    await renderAt('/', {
      data: gatedCourse,
      isLoading: false,
      isError: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /Intermediate/ }));
    await waitFor(() => {
      expect(
        screen
          .queryAllByRole('link')
          .some((a) => a.getAttribute('href')?.includes('/lessons/roll')),
      ).toBe(true);
    });
    // Yaw's row carries no lock text of its own; Roll's does — identify each
    // by its href rather than by accessible name, since Roll's own row text
    // ("Finish Yaw first") would otherwise make a name-based query for "Yaw"
    // ambiguous between the two rows.
    const links = screen.getAllByRole('link');
    const yawLink = links.find((a) =>
      a.getAttribute('href')?.includes('/lessons/yaw'),
    );
    const rollLink = links.find((a) =>
      a.getAttribute('href')?.includes('/lessons/roll'),
    );
    expect(yawLink?.textContent).not.toContain('Finish');
    expect(rollLink?.textContent).toContain('Finish Yaw first');
  });

  it("keeps a free seat's lock but moves its reason out of sight, for screen readers only", async () => {
    // Same inputs as the test above; only the seat plan differs.
    offeringMock.mockReturnValue({ data: { startsOn: null, plan: 'free' } });
    progressMock.mockReturnValue({
      data: {
        lessons: [
          { lessonId: 2, watched: false, done: false, outstanding: [] },
          { lessonId: 3, watched: false, done: false, outstanding: [] },
        ],
        modules: [],
      },
    });
    await renderAt('/', {
      data: gatedCourse,
      isLoading: false,
      isError: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /Intermediate/ }));
    await waitFor(() => {
      expect(
        screen
          .queryAllByRole('link')
          .some((a) => a.getAttribute('href')?.includes('/lessons/roll')),
      ).toBe(true);
    });
    const rollLink = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href')?.includes('/lessons/roll'));
    // Still locked, and still says why to assistive tech…
    expect(rollLink?.textContent).toContain('Finish Yaw first');
    expect(rollLink?.querySelector('.lucide-lock')).not.toBeNull();
    // …but the sentence is not drawn under the row.
    const reason = within(rollLink as HTMLElement).getByText(
      /Finish Yaw first/,
    );
    expect(reason.className).toBe('sr-only');
  });

  it('draws the lock reason for a paid seat', async () => {
    offeringMock.mockReturnValue({ data: { startsOn: null, plan: 'paid' } });
    progressMock.mockReturnValue({
      data: {
        lessons: [
          { lessonId: 2, watched: false, done: false, outstanding: [] },
          { lessonId: 3, watched: false, done: false, outstanding: [] },
        ],
        modules: [],
      },
    });
    await renderAt('/', {
      data: gatedCourse,
      isLoading: false,
      isError: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /Intermediate/ }));
    await waitFor(() => {
      expect(
        screen
          .queryAllByRole('link')
          .some((a) => a.getAttribute('href')?.includes('/lessons/roll')),
      ).toBe(true);
    });
    const rollLink = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href')?.includes('/lessons/roll'));
    const reason = within(rollLink as HTMLElement).getByText(
      /Finish Yaw first/,
    );
    expect(reason.className).not.toContain('sr-only');
  });

  it('shows an author no lock reason on a row a student would see locked', async () => {
    // Identical inputs to the test above, which proves Roll's row DOES carry
    // "Finish Yaw first" for a learner. Whoever the server flagged
    // `viewingAsAuthor` bypasses all three gates server-side, so the row
    // opened when they clicked it — the sidebar was telling them something
    // untrue. The flag comes from the PAYLOAD, not from the viewer's roles:
    // a subject expert authors one course and is a gated learner in every
    // other, so roles cannot answer this question.
    progressMock.mockReturnValue({
      data: {
        lessons: [
          { lessonId: 2, watched: false, done: false, outstanding: [] },
          { lessonId: 3, watched: false, done: false, outstanding: [] },
        ],
        modules: [],
      },
    });
    await renderAt('/', {
      data: { ...gatedCourse, viewingAsAuthor: true },
      isLoading: false,
      isError: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /Intermediate/ }));
    await waitFor(() => {
      expect(
        screen
          .queryAllByRole('link')
          .some((a) => a.getAttribute('href')?.includes('/lessons/roll')),
      ).toBe(true);
    });
    const rollLink = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href')?.includes('/lessons/roll'));
    expect(rollLink?.textContent).not.toContain('Finish');
  });

  it('opens the row once its prerequisite is done', async () => {
    progressMock.mockReturnValue({
      data: {
        lessons: [
          { lessonId: 2, watched: true, done: true, outstanding: [] },
          { lessonId: 3, watched: false, done: false, outstanding: [] },
        ],
        modules: [],
      },
    });
    await renderAt('/', {
      data: gatedCourse,
      isLoading: false,
      isError: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /Intermediate/ }));
    await waitFor(() => {
      expect(
        screen
          .queryAllByRole('link')
          .some((a) => a.getAttribute('href')?.includes('/lessons/roll')),
      ).toBe(true);
    });
    const rollLink = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href')?.includes('/lessons/roll'));
    expect(rollLink?.textContent).not.toContain('Finish');
  });

  it('shows another tier’s module as optional: "Optional" where its ring would be', async () => {
    // 2026-11-27: every released 3D lesson is shown; only the pilot's own
    // tier is required, and only required work carries a ring.
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: leveledCourse,
      isLoading: false,
      isError: false,
    });
    expect(screen.getByText('2 modules · 2 lessons')).toBeDefined();
    const optionalRow = screen.getByRole('button', { name: /Advanced Only/ });
    expect(optionalRow.textContent).toContain('Optional');
    expect(
      screen.queryByRole('progressbar', {
        name: 'Module Advanced Only progress',
      }),
    ).toBeNull();
    // The required module keeps its ring and says nothing of the kind.
    const requiredRow = screen.getByRole('button', { name: /Fundamentals/ });
    expect(requiredRow.textContent).not.toContain('Optional');
    expect(
      screen.getByRole('progressbar', { name: 'Module Fundamentals progress' }),
    ).toBeDefined();
  });

  it('shows an optional lesson with "Optional" in place of its ring, and links it', async () => {
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: leveledCourse,
      isLoading: false,
      isError: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /Advanced Only/ }));
    const link = await screen.findByRole('link', { name: /Vortex Recovery/ });
    expect(link.textContent).toContain('Optional');
    expect(within(link).queryByRole('progressbar')).toBeNull();
  });

  it('shows an out-of-tier lesson to an author, bypassing the level filter', async () => {
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: { ...leveledCourse, viewingAsAuthor: true },
      isLoading: false,
      isError: false,
    });
    expect(screen.getByText('2 modules · 2 lessons')).toBeDefined();
    expect(screen.getByText('Advanced Only')).toBeDefined();
  });

  it('hides that same lesson when the payload says this is not their course', async () => {
    // The Biology professor's sidebar on the Computer Science course: same
    // component, same fixtures, one field different. If this ever renders the
    // author's tree, a course-scoped grant has leaked into a course it does
    // not cover.
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: { ...leveledCourse, viewingAsAuthor: false },
      isLoading: false,
      isError: false,
    });
    // A learner's tree: the other tier's module is there, but as optional.
    expect(
      screen.getByRole('button', { name: /Advanced Only/ }).textContent,
    ).toContain('Optional');
  });

  it('locks a prerequisite-blocked row when the payload says this is not their course', async () => {
    // The other half of the same property, on the locks rather than the
    // filter: identical inputs to the author test above except the flag.
    progressMock.mockReturnValue({
      data: {
        lessons: [
          { lessonId: 2, watched: false, done: false, outstanding: [] },
          { lessonId: 3, watched: false, done: false, outstanding: [] },
        ],
        modules: [],
      },
    });
    await renderAt('/', {
      data: { ...gatedCourse, viewingAsAuthor: false },
      isLoading: false,
      isError: false,
    });
    fireEvent.click(screen.getByRole('button', { name: /Intermediate/ }));
    await waitFor(() => {
      expect(
        screen
          .queryAllByRole('link')
          .some((a) => a.getAttribute('href')?.includes('/lessons/roll')),
      ).toBe(true);
    });
    const rollLink = screen
      .getAllByRole('link')
      .find((a) => a.getAttribute('href')?.includes('/lessons/roll'));
    expect(rollLink?.textContent).toContain('Finish Yaw first');
  });

  it('treats the sidebar as still loading while the level query is pending, never rendering the unfiltered course', async () => {
    // Course details have already arrived; only the level query hasn't. If
    // visibleDetails fell back to the raw payload here, this would render
    // "Advanced Only" (and hand it to computeLessonLocks) before the level
    // query settles.
    levelMock.mockReturnValue({ data: undefined, isError: false });
    const { container } = await renderAt('/', {
      data: leveledCourse,
      isLoading: false,
      isError: false,
    });
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText('Advanced Only')).toBeNull();
  });

  it('shows the level badge for a non-admin pilot', async () => {
    levelMock.mockReturnValue({
      data: { level: 'intermediate', pendingChange: null },
      isError: false,
    });
    await renderAt('/', { data: fakeCourse, isLoading: false, isError: false });
    // fakeCourse also has a MODULE named "Intermediate" — scope the query to
    // the header, where the badge actually renders, to disambiguate.
    const header = screen.getByRole('heading', { level: 2 }).closest('header');
    expect(header).not.toBeNull();
    expect(
      within(header as HTMLElement).getByText('Intermediate'),
    ).toBeDefined();
  });

  it('shows no level badge for an author (bypasses the level system entirely)', async () => {
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: { ...fakeCourse, viewingAsAuthor: true },
      isLoading: false,
      isError: false,
    });
    expect(screen.queryByText('Basic')).toBeNull();
  });

  it('tells a pilot with no level why the sidebar is empty, and lists nothing', async () => {
    levelMock.mockReturnValue({
      data: { level: null, pendingChange: null },
      isError: false,
    });
    await renderAt('/', { data: fakeCourse, isLoading: false, isError: false });
    expect(
      screen.getByText(
        'Your training team hasn’t set your level for this course yet.',
      ),
    ).toBeDefined();
    expect(screen.getByText('0 modules · 0 lessons')).toBeDefined();
    // Said once, by the main pane's live region — the sidebar copy is
    // static text, so a screen reader does not hear it twice.
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByText('Fundamentals')).toBeNull();
    expect(screen.queryByText('Pitch')).toBeNull();
  });

  it('shows a pilot whose level has no lessons the others as optional, not an empty sidebar', async () => {
    levelMock.mockReturnValue({
      data: { level: 'intermediate', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: leveledCourse,
      isLoading: false,
      isError: false,
    });
    expect(
      screen.queryByText(
        'There are no lessons at your level in this course yet.',
      ),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: /Fundamentals/ }).textContent,
    ).toContain('Optional');
  });

  it("heads the course with the month and year of the pilot's offering", async () => {
    offeringMock.mockReturnValue({ data: { startsOn: '2026-11-26' } });
    await renderAt('/', { data: fakeCourse, isLoading: false, isError: false });
    expect(
      screen.getByText('November 2026 · 2 modules · 3 lessons'),
    ).toBeDefined();
  });

  it('shows no month for someone on no offering of the course', async () => {
    await renderAt('/', { data: fakeCourse, isLoading: false, isError: false });
    expect(screen.getByText('2 modules · 3 lessons')).toBeDefined();
  });

  describe('3D Airmanship group', () => {
    const lesson = (slug: string, levelGated: boolean) => ({
      id: slug.length,
      slug,
      name: slug.toUpperCase(),
      hasVideo: false,
      isAvailable: true,
      levels: ['basic'],
      levelGated,
    });
    const mixedCourse = {
      id: 9,
      slug: 'itps',
      name: 'ITPS',
      modules: [
        {
          id: 1,
          slug: 'intro',
          name: 'Intro & Bkgnd',
          lessons: [lesson('intro-1', true)],
        },
        {
          id: 2,
          slug: 'uas',
          name: 'UAS General',
          lessons: [lesson('uas-1', false)],
        },
        {
          id: 3,
          slug: 'fit',
          name: 'Fit-To-Fly',
          lessons: [lesson('fit-1', true), lesson('fit-2', true)],
        },
      ],
    };
    const ready = { data: mixedCourse, isLoading: false, isError: false };

    it('gathers the 3D Airmanship modules under one accordion, last in the list', async () => {
      await renderAt('/', ready, 'itps');
      const nav = screen.getByRole('navigation', { name: 'Course contents' });
      const rows = within(nav)
        .getAllByRole('button')
        .map((b) => b.textContent ?? '');
      expect(rows.map((r) => r.replace(/\d+%$/, '').trim())).toEqual([
        '01UAS General',
        '3D Airmanship',
      ]);
      // A separator sets the group apart, between the two.
      const separator = within(nav).getByRole('separator');
      const groupButton = within(nav).getByRole('button', {
        name: /3D Airmanship/,
      });
      const uasButton = within(nav).getByRole('button', {
        name: /UAS General/,
      });
      expect(
        uasButton.compareDocumentPosition(separator) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        separator.compareDocumentPosition(groupButton) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      // The header still counts every module.
      expect(screen.getByText('3 modules · 4 lessons')).toBeDefined();
    });

    it('opens the group to its modules, and a module to its lessons', async () => {
      await renderAt('/', ready, 'itps');
      fireEvent.click(screen.getByRole('button', { name: /3D Airmanship/ }));
      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /Fit-To-Fly/ }),
        ).toBeDefined();
      });
      expect(
        screen.getByRole('button', { name: /Intro & Bkgnd/ }),
      ).toBeDefined();
      fireEvent.click(screen.getByRole('button', { name: /Fit-To-Fly/ }));
      await waitFor(() => {
        expect(screen.getByRole('link', { name: /FIT-2/ })).toBeDefined();
      });
    });

    const openFitToFly = async () => {
      fireEvent.click(screen.getByRole('button', { name: /3D Airmanship/ }));
      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: /Fit-To-Fly/ }),
        ).toBeDefined();
      });
      fireEvent.click(screen.getByRole('button', { name: /Fit-To-Fly/ }));
      await waitFor(() => {
        expect(screen.getByRole('link', { name: /FIT-2/ })).toBeDefined();
      });
    };
    const rowText = () =>
      screen.getAllByRole('link').map((a) => a.textContent ?? '');

    it("draws a free seat's 3D lessons as the paid rows, each with a lock and a hidden reason", async () => {
      offeringMock.mockReturnValue({ data: { startsOn: null, plan: 'paid' } });
      const paid = await renderAt('/', ready, 'itps');
      await openFitToFly();
      const paidRows = rowText();
      const paidLink = screen.getByRole('link', { name: /FIT-2/ });
      expect(paidLink.querySelector('.lucide-lock')).toBeNull();
      paid.unmount();

      offeringMock.mockReturnValue({ data: { startsOn: null, plan: 'free' } });
      await renderAt('/', ready, 'itps');
      await openFitToFly();
      const freeLink = screen.getByRole('link', { name: /FIT-2/ });
      // The lock icon is the one difference you can see…
      expect(freeLink.querySelector('.lucide-lock')).not.toBeNull();
      const reason = within(freeLink).getByText(
        '3D Airmanship lessons come with the paid plan. Contact your supervisor to upgrade.',
      );
      expect(reason.className).toBe('sr-only');
      // …the same rows, in the same order, otherwise.
      expect(
        rowText().map((t) =>
          t.replace(
            '3D Airmanship lessons come with the paid plan. Contact your supervisor to upgrade.',
            '',
          ),
        ),
      ).toEqual(paidRows);
    });

    it('shows a pilot with no level the 3D modules read only, under how to get them', async () => {
      levelMock.mockReturnValue({
        data: { level: null, pendingChange: null },
        isError: false,
      });
      await renderAt('/', ready, 'itps');
      // Their own module is open to them as usual.
      expect(screen.getByRole('button', { name: /UAS General/ })).toBeDefined();
      const group = screen.getByRole('button', { name: /3D Airmanship/ });
      expect(group.textContent).toContain('not open to you yet');
      fireEvent.click(group);
      await waitFor(() => {
        expect(
          screen.getByText(
            'Contact your supervisor if you want to get 3D certified.',
          ),
        ).toBeDefined();
      });
      const locked = screen.getByRole('list', {
        name: '3D Airmanship modules, not open to you yet',
      });
      expect(
        within(locked)
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual(['01Intro & Bkgnd', '02Fit-To-Fly']);
      // Each row fainter than the last, the last fully gone.
      expect(
        within(locked)
          .getAllByRole('listitem')
          .map((li) => li.style.opacity),
      ).toEqual(['0.8', '0']);
      // Names only: nothing in it opens a module or a lesson.
      expect(within(locked).queryAllByRole('button')).toEqual([]);
      expect(within(locked).queryAllByRole('link')).toEqual([]);
      expect(screen.queryByText('FIT-2')).toBeNull();
    });

    it('does not group the modules of the 3D Airmanship course itself', async () => {
      await renderAt('/', {
        ...ready,
        data: { ...mixedCourse, slug: '3d-airmanship' },
      });
      expect(
        screen.queryByRole('button', { name: /^3D Airmanship/ }),
      ).toBeNull();
      expect(
        screen.getByRole('button', { name: /Intro & Bkgnd/ }),
      ).toBeDefined();
    });
  });

  it('lists the lessons outside 3D Airmanship for a pilot with no level', async () => {
    levelMock.mockReturnValue({
      data: { level: null, pendingChange: null },
      isError: false,
    });
    const [fundamentals, advancedOnly] = leveledCourse.modules;
    await renderAt('/', {
      data: {
        ...leveledCourse,
        modules: [
          fundamentals,
          {
            ...advancedOnly,
            name: 'UAS',
            lessons: advancedOnly.lessons.map((l) => ({
              ...l,
              levelGated: false,
            })),
          },
        ],
      },
      isLoading: false,
      isError: false,
    });
    expect(screen.getByText('1 module · 1 lesson')).toBeDefined();
    expect(screen.getByText('UAS')).toBeDefined();
    expect(screen.queryByText('Fundamentals')).toBeNull();
    expect(screen.queryByText(/hasn’t set your level/)).toBeNull();
  });

  it('shows no empty-state message when the pilot has lessons to see', async () => {
    await renderAt('/', { data: fakeCourse, isLoading: false, isError: false });
    expect(screen.queryByText(/hasn’t set your level/)).toBeNull();
    expect(screen.queryByText(/no lessons at your level/)).toBeNull();
  });

  // A dedicated fixture (not leveledCourse, which omits dependsOn/
  // sequentialLessons/isAvailable/needsVideoWatch) — these two tests are the
  // first in this file to give computeLessonLocks a genuinely non-empty
  // progress payload against a level-gated course, which exercises
  // toGateCourse's real field requirements.
  const archivableCourse = {
    id: 1,
    slug: '3d-airmanship',
    name: '3D Airmanship',
    modules: [
      {
        id: 1,
        slug: 'fundamentals',
        name: 'Fundamentals',
        dependsOn: [],
        sequentialLessons: false,
        lessons: [
          {
            id: 1,
            slug: 'pitch',
            name: 'Pitch',
            hasVideo: false,
            isAvailable: true,
            needsVideoWatch: true,
            dependsOn: [],
            levels: ['basic'],
          },
        ],
      },
      {
        id: 2,
        slug: 'advanced-only',
        name: 'Advanced Only',
        dependsOn: [],
        sequentialLessons: false,
        lessons: [
          {
            id: 11,
            slug: 'vortex',
            name: 'Vortex Recovery',
            hasVideo: false,
            isAvailable: true,
            needsVideoWatch: true,
            dependsOn: [],
            levels: ['advanced'],
          },
        ],
      },
    ],
  };

  it('needs no archive for another tier’s completed lesson: it stays in the tree, optional', async () => {
    // 'vortex' (module 'advanced-only') has levels: ['advanced'] and progress
    // marks it complete. A 'basic' pilot still sees it, as optional.
    progressMock.mockReturnValue({
      data: {
        lessons: [
          {
            lessonId: 11,
            moduleId: 2,
            percent: 100,
            ringPercent: 100,
            watched: true,
            done: true,
            outstanding: [],
          },
        ],
        modules: [],
      },
    });
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: archivableCourse,
      isLoading: false,
      isError: false,
    });
    expect(
      screen.queryByRole('button', { name: /Completed at earlier levels/ }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: /Advanced Only/ }).textContent,
    ).toContain('Optional');
  });

  it('does not archive an out-of-tier lesson that was never completed', async () => {
    progressMock.mockReturnValue({
      data: {
        lessons: [
          {
            lessonId: 11,
            moduleId: 2,
            percent: 40,
            watched: false,
            done: false,
            outstanding: [],
          },
        ],
        modules: [],
      },
    });
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: archivableCourse,
      isLoading: false,
      isError: false,
    });
    expect(
      screen.queryByRole('button', { name: /Completed at earlier levels/ }),
    ).toBeNull();
  });

  /**
   * `getCourseProgress` is not level-aware — it averages over every lesson in
   * the course. The sidebar renders only the lessons this pilot can see, so
   * the server's numbers describe a different course from the one on screen.
   *
   * Here the Basic pilot sees ONE lesson, at 50%. The server's payload says
   * the course is 75% and module 'advanced-only' is 100% — both computed over
   * a lesson this pilot can never open. The assertion is on what the RING was
   * handed, because that is the only thing the pilot ever sees.
   */
  it('draws the rings over the lessons the pilot can actually see', async () => {
    progressMock.mockReturnValue({
      data: {
        percent: 75,
        lessons: [
          {
            lessonId: 1,
            moduleId: 1,
            percent: 50,
            ringPercent: 50,
            watched: false,
            done: false,
            outstanding: [],
          },
          {
            lessonId: 11,
            moduleId: 2,
            percent: 100,
            watched: true,
            done: true,
            outstanding: [],
          },
        ],
        modules: [
          { moduleId: 1, percent: 50 },
          { moduleId: 2, percent: 100 },
        ],
      },
    });
    levelMock.mockReturnValue({
      data: { level: 'basic', pendingChange: null },
      isError: false,
    });
    await renderAt('/', {
      data: archivableCourse,
      isLoading: false,
      isError: false,
    });

    expect(
      screen
        .getByRole('progressbar', { name: 'Course 3D Airmanship progress' })
        .getAttribute('aria-valuenow'),
    ).toBe('50');

    // The out-of-tier module is not rendered at all, so only the visible one
    // has a ring — and it reads the visible lesson's percent, not the
    // server's module row.
    expect(
      screen
        .getByRole('progressbar', { name: 'Module Fundamentals progress' })
        .getAttribute('aria-valuenow'),
    ).toBe('50');
    expect(
      screen.queryByRole('progressbar', {
        name: 'Module Advanced Only progress',
      }),
    ).toBeNull();
  });

  it('hands the ring the debrief state and its staged ringPercent, not the completion percent', async () => {
    progressMock.mockReturnValue({
      data: {
        percent: 100,
        lessons: [
          {
            lessonId: 1,
            moduleId: 1,
            // Done, but the debrief is not passed yet: the ring shows the
            // staged 75, not the completion 100.
            percent: 100,
            ringPercent: 75,
            watched: true,
            done: true,
            outstanding: [],
            debrief: {
              clockStartAt: '2020-01-01T00:00:00.000Z',
              passed: false,
              lastFinishedAt: null,
              hasOpenAttempt: false,
              waitServed: false,
              mastery: { cleared: 5, total: 7 },
              bearing: true,
            },
          },
        ],
        modules: [{ moduleId: 1, percent: 100 }],
      },
    });
    await renderAt('/course/3d-airmanship/modules/fundamentals/lessons/pitch', {
      data: archivableCourse,
      isLoading: false,
      isError: false,
    });

    fireEvent.click(screen.getByRole('button', { name: /Fundamentals/ }));
    await waitFor(() => {
      expect(
        screen.getByRole('progressbar', {
          name: 'Lesson Pitch, 75% complete, debrief ready',
        }).textContent,
      ).toContain('D');
    });
    // The course reads the mean of the visible rings: the one lesson, 75.
    expect(
      screen
        .getByRole('progressbar', { name: 'Course 3D Airmanship progress' })
        .getAttribute('aria-valuenow'),
    ).toBe('75');
  });
});

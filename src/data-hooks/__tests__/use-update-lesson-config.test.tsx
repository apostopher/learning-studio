// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CourseBoard } from '#/lib/admin-schemas';
import { dataKeys } from '../keys';
import { useUpdateLessonConfig } from '../use-update-lesson-config';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

const COURSE_ID = 7;

function makeHarness() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const board: CourseBoard = {
    course: {
      id: COURSE_ID,
      name: 'C',
      slug: 'c',
      description: null,
      imageUrlAvif: null,
      imageUrlWebp: null,
      homePageUrl: null,
    },
    modules: [
      {
        id: 1,
        name: 'M',
        slug: 'm',
        imageUrlAvif: null,
        imageUrlWebp: null,
        rank: 1,
        requiredSubscriptions: ['associate'],
        dependsOn: [],
        sequentialLessons: true,
        learnerCount: 0,
        owner: { id: 1, name: 'M' },
        otherCourseCount: 0,
        lessons: [
          {
            id: 10,
            name: 'L',
            slug: 'l',
            rank: 1,
            isAvailable: false,
            hasDebrief: true,
            needsVideoWatch: true,
            requiredSubscriptions: [],
            levels: [],
            isConfigured: false,
            quizQuestionCount: 0,
            version: '1.0',
            disciplineVersion: '1.0',
            dependsOn: [],
            videoProvider: null,
            videoRef: null,
          },
        ],
      },
    ],
    remixes: [],
  };
  client.setQueryData(dataKeys.courseBoard(COURSE_ID), board);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

function lessonInCache(client: QueryClient) {
  const data = client.getQueryData<CourseBoard>(
    dataKeys.courseBoard(COURSE_ID),
  );
  return data?.modules[0].lessons[0];
}

afterEach(() => vi.restoreAllMocks());

describe('useUpdateLessonConfig', () => {
  it('optimistically patches the lesson in the board cache', async () => {
    const { client, wrapper } = makeHarness();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 200 }),
    );
    const { result } = renderHook(() => useUpdateLessonConfig(COURSE_ID), {
      wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync({
        lessonId: 10,
        patch: { needsVideoWatch: false },
      });
    });

    const board = client.getQueryData<CourseBoard>(
      dataKeys.courseBoard(COURSE_ID),
    );
    expect(board?.modules[0].lessons[0].needsVideoWatch).toBe(false);
  });

  it('rolls back the cache on error', async () => {
    const { client, wrapper } = makeHarness();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('bad', { status: 500 }),
    );
    const { result } = renderHook(() => useUpdateLessonConfig(COURSE_ID), {
      wrapper,
    });

    await act(async () => {
      await result.current
        .mutateAsync({ lessonId: 10, patch: { needsVideoWatch: false } })
        .catch(() => {});
    });

    const board = client.getQueryData<CourseBoard>(
      dataKeys.courseBoard(COURSE_ID),
    );
    expect(board?.modules[0].lessons[0].needsVideoWatch).toBe(true);
  });

  it('PATCHes the patch as JSON to the lesson route', async () => {
    const { wrapper } = makeHarness();
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 200 }));
    const { result } = renderHook(() => useUpdateLessonConfig(COURSE_ID), {
      wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync({
        lessonId: 10,
        patch: { hasDebrief: false },
      });
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/admin/lessons/10');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(init?.body as string)).toEqual({ hasDebrief: false });
  });

  it('flips the board cache before the request resolves', async () => {
    const { client, wrapper } = makeHarness();
    let release: (() => void) | undefined;
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(new Response(null, { status: 200 }));
        }),
    );
    const { result } = renderHook(() => useUpdateLessonConfig(COURSE_ID), {
      wrapper,
    });

    await act(async () => {
      result.current.mutate({
        lessonId: 10,
        patch: { needsVideoWatch: false },
      });
    });

    // The point of the whole feature: the chip already reads its new value
    // with the request still open, so no spinner is needed.
    expect(lessonInCache(client)?.needsVideoWatch).toBe(false);
    await act(async () => {
      release?.();
    });
  });

  it('invalidates once for a run of taps, not once per tap', async () => {
    const { client, wrapper } = makeHarness();
    const releases: Array<() => void> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          releases.push(() => resolve(new Response(null, { status: 200 })));
        }),
    );
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(() => useUpdateLessonConfig(COURSE_ID), {
      wrapper,
    });

    await act(async () => {
      result.current.mutate({
        lessonId: 10,
        patch: { needsVideoWatch: false },
      });
      result.current.mutate({ lessonId: 10, patch: { hasDebrief: false } });
    });

    await act(async () => {
      releases[0]?.();
    });
    // The first settle must NOT refetch: the server has not taken the second
    // write yet, so a refetch here would snap the second chip back.
    expect(invalidateSpy).not.toHaveBeenCalled();

    await act(async () => {
      releases[1]?.();
    });
    // Once per KEY, once per RUN — not once per tap. The count is 3 because
    // this hook now invalidates three readers of the same lesson (this
    // course's board, the org editor's board, the org library); what the
    // batching guarantees is that a two-tap run settles them once, not twice.
    // Asserting the keys rather than a bare count keeps this test about the
    // batching instead of about how many readers happen to exist.
    expect(invalidateSpy).toHaveBeenCalledTimes(3);
    expect(
      invalidateSpy.mock.calls.map(
        ([arg]) => (arg as { queryKey: unknown[] }).queryKey,
      ),
    ).toEqual([
      ['admin', 'course-board', COURSE_ID],
      ['admin', 'editor-board'],
      ['admin', 'library'],
    ]);
  });

  it('keeps a later tap when an earlier one fails mid-run', async () => {
    const { client, wrapper } = makeHarness();
    const settles: Array<(ok: boolean) => void> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise((resolve) => {
          settles.push((ok) =>
            resolve(new Response(null, { status: ok ? 200 : 500 })),
          );
        }),
    );
    const { result } = renderHook(() => useUpdateLessonConfig(COURSE_ID), {
      wrapper,
    });

    await act(async () => {
      result.current.mutate({
        lessonId: 10,
        patch: { needsVideoWatch: false },
      });
      result.current.mutate({ lessonId: 10, patch: { hasDebrief: false } });
    });

    await act(async () => {
      settles[0]?.(false);
    });

    // Rolling back to the first tap's snapshot would erase the second tap the
    // author already watched take effect.
    expect(lessonInCache(client)?.hasDebrief).toBe(false);

    await act(async () => {
      settles[1]?.(true);
    });
  });
});

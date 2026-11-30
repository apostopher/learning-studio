import type { PlaybackSource } from '#/lib/admin-schemas';
import { PRIMARY_VIDEO_LANG, type VideoLang } from '#/lib/video-languages';

/** Query-key factory for typesafe TanStack Query hooks in src/data-hooks/. */
export const dataKeys = {
  adminCourses: () => ['admin', 'courses'] as const,
  /**
   * Offerings for one date window. The window is IN the key: two windows are
   * genuinely different result sets, and sharing one entry between them would
   * show the previous window's bars until a refetch landed.
   */
  offerings: (from: string, to: string) =>
    ['admin', 'offerings', from, to] as const,
  /** Every window at once — the prefix a write invalidates. */
  allOfferings: () => ['admin', 'offerings'] as const,
  /**
   * Every per-course board at once — the prefix `courseBoard` is built on.
   *
   * Exists because a lesson is org-owned and can be shown by several courses:
   * a write to the lesson changes EVERY board showing it, and the caller often
   * knows no course id at all.
   */
  courseBoards: () => ['admin', 'course-board'] as const,
  courseBoard: (courseId: number) =>
    [...dataKeys.courseBoards(), courseId] as const,
  /**
   * Mutation key, not a query key: it lets a settling lesson-config write ask
   * whether it is the last one in flight before invalidating the board.
   */
  updateLessonConfig: (courseId: number) =>
    ['admin', 'update-lesson-config', courseId] as const,
  courseCredentials: (courseId: number) =>
    ['admin', 'course-credentials', courseId] as const,
  /**
   * Every course's playback for one lesson — the prefix a video swap
   * invalidates: the working copy can be previewed through any course.
   */
  lessonPlaybacks: (lessonId: number) =>
    ['admin', 'lesson-playback', lessonId] as const,
  /**
   * Keyed by COURSE as well as lesson because the answer is: the route
   * guards on the named course and signs the URL with that course's provider
   * credentials, so the same lesson previewed from two courses is two
   * different signed URLs. One shared entry would hand the second course
   * the first's URL until it went stale. By source for the same reason: the
   * course's version and the working copy can hold different videos.
   */
  lessonPlayback: (
    lessonId: number,
    courseId: number,
    source: PlaybackSource,
    lang: VideoLang = PRIMARY_VIDEO_LANG,
  ) => [...dataKeys.lessonPlaybacks(lessonId), courseId, source, lang] as const,
  /** Every language and course of one lesson's captions status. */
  lessonCaptionsAll: (lessonId: number) =>
    ['admin', 'lesson-captions', lessonId] as const,
  lessonCaptions: (lessonId: number, courseId: number, lang: VideoLang) =>
    [...dataKeys.lessonCaptionsAll(lessonId), courseId, lang] as const,
  /** Every course's posters — the prefix `lessonPosters` is built on. */
  allLessonPosters: () => ['admin', 'lesson-posters'] as const,
  lessonPosters: (courseId: number) =>
    [...dataKeys.allLessonPosters(), courseId] as const,
  /**
   * A discipline shelf's posters (`UNTITLED_DISCIPLINE_ID` for the org bag).
   * Under the same prefix as the course keys, so one invalidation refreshes
   * a shelf and the boards.
   */
  disciplineLessonPosters: (disciplineId: number) =>
    [...dataKeys.allLessonPosters(), 'discipline', disciplineId] as const,
  /**
   * Mutation key every write of one lesson's content registers under, so the
   * Version field knows any of them is in flight.
   */
  lessonContentWrite: (lessonId: number) =>
    ['admin', 'lesson-content-write', lessonId] as const,
  /** The writes the Save button makes: material, or the version alone. */
  lessonSave: (lessonId: number) =>
    [...dataKeys.lessonContentWrite(lessonId), 'save'] as const,
  /** The SME's running notes on a lesson's versions. */
  lessonVersionNotes: (lessonId: number) =>
    ['admin', 'lesson-version-notes', lessonId] as const,
  /** Which video a lesson has (provider + ref) — the dialog's prefill. */
  lessonVideo: (lessonId: number) =>
    ['admin', 'lesson-video', lessonId] as const,
  /** A lesson's translated videos (`{ lang, provider, ref }[]`) — the Video tab's list. */
  lessonAlternateVideos: (lessonId: number) =>
    ['admin', 'lesson-alternate-videos', lessonId] as const,
  lessonMaterial: (lessonId: number) =>
    ['admin', 'lesson-material', lessonId] as const,
  /** `null` is the shared (no-course) training documents. */
  courseEmbeddings: (courseId: number | null) =>
    ['admin', 'course-embeddings', courseId] as const,
  courseOnboarding: (courseId: number) =>
    ['admin', 'course-onboarding', courseId] as const,
  courseNewsSources: (courseId: number) =>
    ['admin', 'course-news-sources', courseId] as const,
  courseStaff: (courseId: number) =>
    ['admin', 'course-staff', courseId] as const,
  // Keyed by search term: each term is its own cached answer, which is what
  // lets the picker retype a prefix without re-hitting the server.
  courseStaffCandidates: (courseId: number, query: string) =>
    ['admin', 'course-staff-candidates', courseId, query] as const,
  // Accounts and pending invitees arrive together, so one key covers both.
  adminUsers: () => ['admin', 'users'] as const,
  userLevelHistory: (profileId: number, courseId: number) =>
    ['admin', 'user-level-history', profileId, courseId] as const,
  rolePermissions: () => ['admin', 'role-permissions'] as const,
  // Personas are org-level, so the list is not keyed by course — every course
  // in the active org sees the same set.
  personas: () => ['admin', 'personas'] as const,
  coursePersona: (courseId: number | null) =>
    ['admin', 'course-persona', courseId] as const,
  /** One page of learners' Viper chats (AI Training > Sessions). */
  viperSessions: (page: number) => ['admin', 'viper-sessions', page] as const,
  /** One learner chat's transcript. */
  viperSession: (chatId: string | null) =>
    ['admin', 'viper-session', chatId] as const,
  lessonProgress: (lessonSlug: string) =>
    ['user', 'video-progress', lessonSlug] as const,
  myLevel: (courseSlug: string) => ['user', 'my-level', courseSlug] as const,
  myOffering: (courseSlug: string) =>
    ['user', 'my-offering', courseSlug] as const,
  viperAccess: () => ['user', 'viper-access'] as const,
  courseHomePageCard: (courseSlug: string) =>
    ['course', courseSlug, 'home-page-card'] as const,
  /** Every course's progress summary: the prefix of the key below. */
  allCourseProgressSummaries: () => ['course', 'progress-summary'] as const,
  courseProgressSummary: (slug: string) =>
    [...dataKeys.allCourseProgressSummaries(), slug] as const,
  allDebriefStatuses: () => ['user', 'debrief-status'] as const,
  /** One lesson's debrief state, as the Debrief tab reads it. */
  debriefStatus: (courseSlug: string, lessonSlug: string) =>
    [...dataKeys.allDebriefStatuses(), courseSlug, lessonSlug] as const,
  allDebriefAttempts: () => ['user', 'debrief-attempt'] as const,
  /**
   * A pilot's open debrief attempt on one lesson (questions, answers, draft).
   * The attempt is the lesson's, but its scores are judged on the course's quiz
   * and pass mark.
   */
  debriefAttempt: (courseSlug: string, lessonSlug: string) =>
    [...dataKeys.allDebriefAttempts(), courseSlug, lessonSlug] as const,
  myCourses: () => ['user', 'my-courses'] as const,
  onboardingSession: (courseSlug: string) =>
    ['user', 'onboarding-session', courseSlug] as const,
  onboardingProgress: (courseSlug: string) =>
    ['user', 'onboarding-progress', courseSlug] as const,
  skaProfile: (courseSlug: string) =>
    ['user', 'ska-profile', courseSlug] as const,
  chats: () => ['user', 'chats'] as const,
  chatMessages: (chatId: string) => ['user', 'chat-messages', chatId] as const,
  videoCallAllowance: () => ['video-call', 'allowance'] as const,
  videoCall: (id: string) => ['video-call', id] as const,
  subscribedSlugs: () => ['user', 'subscribed-slugs'] as const,
  courseResume: (courseSlug: string) =>
    ['course', 'resume', courseSlug] as const,
  allLessonQuizResults: () => ['user', 'lesson-quiz-result'] as const,
  lessonQuizResult: (lessonSlug: string) =>
    [...dataKeys.allLessonQuizResults(), lessonSlug] as const,
  library: (courseSlug: string) => ['course', 'library', courseSlug] as const,
  courseNews: (courseSlug: string) => ['course', 'news', courseSlug] as const,
  /**
   * The org-wide knowledge library (admin lesson catalog), not to be confused
   * with `library` above — that key is the unrelated, course-scoped learner
   * file library keyed by `courseSlug`. This one is org-scoped with no
   * parameter, so it cannot reuse that name without colliding.
   */
  orgLibrary: () => ['admin', 'library'] as const,
  editorBoard: () => ['admin', 'editor-board'] as const,
  /**
   * Mutation key for the org editor's quickshot chips. Separate from
   * `updateLessonConfig`, which is keyed per course: this board is not, and
   * sharing the key would make one board's in-flight count decide when the
   * other's optimistic values are reconciled.
   */
  updateEditorLessonConfig: () =>
    ['admin', 'editor-board', 'lesson-config'] as const,
  /** Mutation key for showing and hiding lessons in courses. */
  setLessonVisibility: () => ['admin', 'lesson-visibility'] as const,
  /** Mutation key for the library's Update levels board. */
  setLibraryLessonLevels: () => ['admin', 'library', 'lesson-levels'] as const,
} as const;

import { z } from 'zod';
import { lessonVersionSchema } from '#/lib/lesson-version';
import { PassMarkSchema } from '#/lib/pass-mark';
import { alternateLangSchema, videoLangSchema } from '#/lib/video-languages';
import { PROVIDER_IDS } from '#/lib/video-providers';
import { PLAYBACK_FAILURE_CODES } from '#/lib/video-providers/errors';
import { muxCredentialShape } from '#/lib/video-providers/mux';
import {
  CourseLessonDependencySchema,
  LessonLevelsSchema,
  LessonMaterialGenerationSchema,
  OtherVideoIdSchema,
  StoredUserLevelSchema,
  SubscriptionsSchema,
  UserLevelSchema,
} from '#/types';

export const ADMIN_ROLE = 'admin';

/** Course summary as delivered by GET /api/admin/courses (dates arrive as ISO strings). */
export const adminCourseSummarySchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  // Carried so the Courses screen's edit modal can prefill it — without it,
  // saving name or cover from that screen would blank the description.
  description: z.string().nullable(),
  imageUrlAvif: z.string().nullable(),
  imageUrlWebp: z.string().nullable(),
  // Carried for the same reason as `description`: the edit modal prefills it.
  homePageUrl: z.string().nullable(),
  updatedAt: z.coerce.date(),
  moduleCount: z.number(),
  lessonCount: z.number(),
  passMark: z.number(),
});
export type AdminCourseSummary = z.infer<typeof adminCourseSummarySchema>;

export const updatePassMarkInputSchema = z.object({ passMark: PassMarkSchema });
export type UpdatePassMarkInput = z.infer<typeof updatePassMarkInputSchema>;

/** A full course row as delivered over JSON (dates coerced back to Date). */
export const courseSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  imageUrlAvif: z.string().nullable(),
  imageUrlWebp: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});
export type Course = z.infer<typeof courseSchema>;

/** Input accepted by POST /api/admin/courses. */
export const createCourseInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  description: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().trim().max(2000).optional(),
  ),
  // Set programmatically by the image upload flow (never user-typed, never
  // '' — the field is undefined until an upload resolves), so a plain optional
  // URL keeps the react-hook-form value type clean (string | undefined).
  imageUrlAvif: z.string().url().optional(),
  imageUrlWebp: z.string().url().optional(),
  /** The course's page on the marketing site. Empty clears it. */
  homePageUrl: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z
      .string()
      .trim()
      .max(2000)
      .url('Enter a full web address, starting with https://')
      .refine((url) => /^https?:\/\//i.test(url), {
        message: 'Enter a full web address, starting with https://',
      })
      .optional(),
  ),
});
export type CreateCourseInput = z.infer<typeof createCourseInputSchema>;

/** Input accepted by PATCH /api/admin/courses/:id — same shape as create. */
export const updateCourseInputSchema = createCourseInputSchema;
export type UpdateCourseInput = z.infer<typeof updateCourseInputSchema>;

export const createModuleInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  // Set programmatically by the image upload flow (never user-typed).
  imageUrlAvif: z.string().url().optional(),
  imageUrlWebp: z.string().url().optional(),
});
export type CreateModuleInput = z.infer<typeof createModuleInputSchema>;

/**
 * Copy a discipline (library) module into a course — the editor's drag of a
 * library module onto a course column. `afterModuleId` is the course module
 * it was dropped on; null (the column itself) appends.
 */
export const copyDisciplineModuleInputSchema = z
  .object({
    /** Null only with `onlyLessonId`: a lesson that is in no library module. */
    disciplineModuleId: z.number().int().positive().nullable(),
    afterModuleId: z.number().int().positive().nullable(),
    /**
     * Bring only this one lesson along — a single library lesson dropped on a
     * course, off its modules, creates its library module around it. Must be a
     * lesson of `disciplineModuleId`; omitted brings every lesson.
     */
    onlyLessonId: z.number().int().positive().optional(),
  })
  .refine(
    (v) => v.disciplineModuleId !== null || v.onlyLessonId !== undefined,
    { message: 'A library module or a lesson is required' },
  );
export type CopyDisciplineModuleInput = z.infer<
  typeof copyDisciplineModuleInputSchema
>;

/** Input accepted by POST /api/admin/disciplines/:id/modules. */
export const createDisciplineModuleInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
});
export type CreateDisciplineModuleInput = z.infer<
  typeof createDisciplineModuleInputSchema
>;

/** Rename body for PATCH /api/admin/discipline-modules/:id. */
export const renameDisciplineModuleInputSchema = z
  .object({ name: z.string().trim().min(1).max(120) })
  .strict();
export type RenameDisciplineModuleInput = z.infer<
  typeof renameDisciplineModuleInputSchema
>;

/** Reorder body for PATCH /api/admin/discipline-modules/:id. */
export const reorderDisciplineModuleInputSchema = z
  .object({
    prevModuleId: z.number().int().positive().nullable(),
    nextModuleId: z.number().int().positive().nullable(),
  })
  .strict()
  .refine((v) => v.prevModuleId !== null || v.nextModuleId !== null, {
    message: 'At least one neighbor is required',
  });
export type ReorderDisciplineModuleInput = z.infer<
  typeof reorderDisciplineModuleInputSchema
>;

/** Input accepted by PATCH /api/admin/lessons/:id/library-placement. */
export const libraryPlacementInputSchema = z
  .object({
    /** Destination discipline; null releases the lesson to the org-level Untitled bag. */
    disciplineId: z.number().int().positive().nullable(),
    disciplineModuleId: z.number().int().positive().nullable(),
    prevLessonId: z.number().int().positive().nullable(),
    nextLessonId: z.number().int().positive().nullable(),
  })
  .strict()
  // The bag has no boxes and keeps no order.
  .refine(
    (v) =>
      v.disciplineId !== null ||
      (v.disciplineModuleId === null &&
        v.prevLessonId === null &&
        v.nextLessonId === null),
    'A lesson released to Untitled names no module or neighbours',
  );
export type LibraryPlacementInput = z.infer<typeof libraryPlacementInputSchema>;

export const remixCourseInputSchema = z.object({
  sourceCourseId: z.number().int().positive(),
});
export type RemixCourseInput = z.infer<typeof remixCourseInputSchema>;

/** PATCH body for renaming / updating a module's details (name + cover image). */
export const updateModuleInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  imageUrlAvif: z.string().url().optional(),
  imageUrlWebp: z.string().url().optional(),
});
export type UpdateModuleInput = z.infer<typeof updateModuleInputSchema>;

export const createLessonInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
});
export type CreateLessonInput = z.infer<typeof createLessonInputSchema>;

/**
 * `POST /api/admin/disciplines/:id/lessons` — the library's "add lesson".
 * `disciplineModuleId` files the new lesson into one of the discipline's
 * modules at birth (the action lives on each module's header); `null` or
 * absent files it into Untitled. The route refuses a module of another
 * discipline as not found.
 */
export const createLibraryLessonInputSchema = createLessonInputSchema
  .extend({
    disciplineModuleId: z.number().int().positive().nullable().optional(),
  })
  .strict();
export type CreateLibraryLessonInput = z.infer<
  typeof createLibraryLessonInputSchema
>;

/**
 * `POST /api/admin/modules/:moduleId/lessons`: link an existing library lesson
 * into the module. Lessons are created in Disciplines only.
 */
export const addModuleLessonInputSchema = z
  .object({ lessonId: z.number().int().positive() })
  .strict();
export type AddModuleLessonInput = z.infer<typeof addModuleLessonInputSchema>;

/** The 409 of deleting a lesson some course shows. */
export const lessonInUseSchema = z.object({
  error: z.string(),
  code: z.literal('in-use'),
  courses: z.array(z.object({ id: z.number(), name: z.string() })),
});
export type LessonInUseBody = z.infer<typeof lessonInUseSchema>;

/**
 * The version a content write moves the lesson to; absent keeps the current
 * one.
 */
const contentVersion = { version: lessonVersionSchema.optional() };

export const renameLessonInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  ...contentVersion,
});
export type RenameLessonInput = z.infer<typeof renameLessonInputSchema>;

/** PATCH body changing the version alone. Strict: it must not eat a setting. */
export const setLessonVersionInputSchema = z
  .object({ version: lessonVersionSchema })
  .strict();
export type SetLessonVersionInput = z.infer<typeof setLessonVersionInputSchema>;

/** Longest version notes kept: a running log, not a document. */
export const LESSON_VERSION_NOTES_MAX = 4000;

/** PUT body of a lesson's version notes: the whole running note. */
export const setLessonVersionNotesInputSchema = z
  .object({
    notes: z
      .string()
      .max(
        LESSON_VERSION_NOTES_MAX,
        `Keep notes under ${LESSON_VERSION_NOTES_MAX} characters`,
      ),
  })
  .strict();
export type SetLessonVersionNotesInput = z.infer<
  typeof setLessonVersionNotesInputSchema
>;

/** POST body of the material save. */
export const saveLessonMaterialInputSchema =
  LessonMaterialGenerationSchema.extend(contentVersion);
export type SaveLessonMaterialInput = z.infer<
  typeof saveLessonMaterialInputSchema
>;

// Canonical id list lives in PROVIDER_IDS (src/lib/video-providers); derive
// the schema from it so adding a provider can't drift between the two.
export const providerIdSchema = z.enum(PROVIDER_IDS);
export type ProviderId = z.infer<typeof providerIdSchema>;

/** Which of a lesson's content to preview: a course's version, or the working copy. */
export type PlaybackSource = 'course' | 'discipline';

/**
 * A lesson on a course's board. Its content (name, video, quiz count) is the
 * version the course is on, and whether its learners see it; the other
 * settings are the lesson's, shared by every course.
 */
export const boardLessonSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  rank: z.coerce.number(),
  isAvailable: z.boolean(),
  hasDebrief: z.boolean(),
  /** Whether the learner must watch the video before the lesson completes. */
  needsVideoWatch: z.boolean(),
  requiredSubscriptions: SubscriptionsSchema,
  levels: LessonLevelsSchema,
  /** A lesson counts as configured once it has a video. */
  isConfigured: z.boolean(),
  /**
   * How many questions the authored quiz holds. Needed so the Debrief toggle
   * can say what turning it on actually costs — `has_debrief` suppresses the
   * Quiz tab outright, and "this may hide something" without a number is
   * barely better than saying nothing.
   */
  quizQuestionCount: z.number(),
  /**
   * Explicit prerequisites for this lesson. A non-empty array takes this
   * lesson OFF its module's derived chain entirely — see
   * `effectivePrerequisites`.
   */
  dependsOn: z.array(CourseLessonDependencySchema),
  videoProvider: providerIdSchema.nullable(),
  videoRef: z.string().nullable(),
  /** The version this course is on. Staff-only, like the two below. */
  version: z.string(),
  /** The working copy's version: what updating this course would take. */
  disciplineVersion: z.string(),
  /** When the working copy's content was last edited. */
});
export type BoardLesson = z.infer<typeof boardLessonSchema>;

/**
 * The course whose `modules.course_id` this is — who may rename, delete or
 * restructure the module. On a board it differs from the board's course
 * exactly when the module is BORROWED through a remix; the editor draws
 * provenance and withholds edit controls from that difference.
 */
export const boardModuleOwnerSchema = z.object({
  id: z.number(),
  name: z.string(),
});
export type BoardModuleOwner = z.infer<typeof boardModuleOwnerSchema>;

export const boardModuleSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  imageUrlAvif: z.string().nullable(),
  imageUrlWebp: z.string().nullable(),
  rank: z.coerce.number(),
  requiredSubscriptions: SubscriptionsSchema,
  /**
   * Slugs of modules that must be finished before this one opens. Unscoped
   * text in the database, so it can hold slugs of deleted or other-course
   * modules; gating and the picker both ignore anything that matches no
   * module in this course.
   */
  dependsOn: z.array(z.string()),
  /**
   * Whether this module's lessons must be taken in rank order. Expanded into
   * prerequisites at gate time rather than stored per lesson — see
   * `modules.sequential_lessons`.
   */
  sequentialLessons: z.boolean(),
  /**
   * Distinct learners with watch progress in this module. Shown beside the
   * dependency picker so adding a prerequisite that locks people out mid-course
   * is a visible decision rather than an accident.
   */
  learnerCount: z.number(),
  owner: boardModuleOwnerSchema,
  /**
   * Placements of this module in courses OTHER than this board's. Said out
   * loud in the delete dialog: deleting a remixed source's module silently
   * reshapes every remixer, which is inherent to a live reference.
   */
  otherCourseCount: z.number(),
  lessons: z.array(boardLessonSchema),
});
export type BoardModule = z.infer<typeof boardModuleSchema>;

/** What copying a discipline module into a course created, and what it left out. */
export const copiedModuleSchema = z.object({
  module: boardModuleSchema,
  placedLessonIds: z.array(z.number()),
  /** Lessons the course already taught, left where they were. */
  skipped: z.array(z.object({ id: z.number(), name: z.string() })),
});
export type CopiedModule = z.infer<typeof copiedModuleSchema>;

/** The course header delivered with the editor board. */
export const boardCourseSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  imageUrlAvif: z.string().nullable(),
  imageUrlWebp: z.string().nullable(),
  /** For the edit modal's prefill; see `adminCourseSummarySchema`. */
  homePageUrl: z.string().nullable(),
});
export type BoardCourse = z.infer<typeof boardCourseSchema>;

export const courseBoardSchema = z.object({
  course: boardCourseSchema,
  modules: z.array(boardModuleSchema),
  /** The courses this one borrows from. Editor only — never in the learner payload. */
  remixes: z.array(z.object({ sourceCourseId: z.number() })),
});
export type CourseBoard = z.infer<typeof courseBoardSchema>;

export const reorderModuleInputSchema = z
  .object({
    /**
     * The course whose rail was dragged. Position belongs to the VIEWING
     * course — a borrowed module sits at one rank in its owner and another
     * here — so the guard and the write both use this, never the owner.
     */
    courseId: z.number().int().positive(),
    prevModuleId: z.number().int().positive().nullable(),
    nextModuleId: z.number().int().positive().nullable(),
  })
  .refine((v) => v.prevModuleId !== null || v.nextModuleId !== null, {
    message: 'At least one neighbor is required',
  });
export type ReorderModuleInput = z.infer<typeof reorderModuleInputSchema>;

/**
 * Replace a module's prerequisites wholesale. The full array is sent every
 * time rather than an add/remove delta, so a request that arrives out of order
 * cannot merge two states into one that the admin never chose.
 *
 * Slugs are validated for shape only — that they name real, same-course,
 * non-cyclic modules is checked server-side against live rows, since a client
 * holding a stale board cannot decide it.
 */
export const updateModuleDependenciesInputSchema = z.object({
  dependsOn: z.array(z.string().min(1)).max(100),
});
export type UpdateModuleDependenciesInput = z.infer<
  typeof updateModuleDependenciesInputSchema
>;

/** Turn a module's derived lesson chain on or off. */
export const updateModuleSequentialInputSchema = z
  .object({ sequentialLessons: z.boolean() })
  .strict();
export type UpdateModuleSequentialInput = z.infer<
  typeof updateModuleSequentialInputSchema
>;

/**
 * Replace a lesson's explicit prerequisites. Slugs only — `moduleSlug` is not
 * accepted or stored, because lesson slugs are globally unique and a stored
 * module goes stale the moment the lesson moves.
 *
 * Prerequisites live on the PLACEMENT (`module_lessons`, one row per
 * `(module, lesson)`), not the lesson, and a lesson can sit in several
 * modules at once — see admin.ts's `updateLessonDependencies` doc comment.
 * `moduleId` names which placement; the sequencing tab always sends it,
 * since a course can show one lesson twice (its own module and a borrowed
 * one). `courseId` is the fallback key for a body without `moduleId` — "the
 * lesson's placement in this course" — and is required so a shared-library
 * lesson, which has no single "the" course, never has to be guessed at.
 * Authority follows the module's OWNER either way, never `courseId`.
 */
export const updateLessonDependenciesInputSchema = z
  .object({
    courseId: z.number().int().positive(),
    moduleId: z.number().int().positive().optional(),
    dependsOn: z.array(z.string().min(1)).max(100),
  })
  .strict();
export type UpdateLessonDependenciesInput = z.infer<
  typeof updateLessonDependenciesInputSchema
>;

/**
 * Move a lesson from `fromModuleId` to `targetModuleId` (possibly the same
 * module) between the given neighbors. Both neighbors are null when the
 * lesson lands in an empty module.
 *
 * `fromModuleId` names WHICH placement moves: a placement is one
 * (module, lesson) row, and a course can show the same lesson twice — in a
 * module it owns and in one it borrowed through a remix — so the lesson id
 * alone matches two rows. It is also what the route guards the OWNER of:
 * taking a lesson out of a module is that module's owner's authority (spec,
 * Permissions row 2), which the target's owner alone cannot vouch for.
 */
export const movePlacementBodySchema = z.object({
  targetModuleId: z.number().int().positive(),
  prevLessonId: z.number().int().positive().nullable(),
  nextLessonId: z.number().int().positive().nullable(),
});
/**
 * `PATCH /api/admin/modules/:moduleId/lessons/:lessonId` takes the source
 * module from its URL, so its body is the destination alone.
 */
export type MovePlacementBody = z.infer<typeof movePlacementBodySchema>;
export const moveLessonInputSchema = movePlacementBodySchema.extend({
  fromModuleId: z.number().int().positive(),
});
export type MoveLessonInput = z.infer<typeof moveLessonInputSchema>;

/** PATCH body for one lesson in one course. */
export const setLessonVisibilityInputSchema = z
  .object({ isVisible: z.boolean() })
  .strict();

/** PATCH body for the lesson Config tab. Every field optional; at least one required. */
export const updateLessonConfigInputSchema = z
  .object({
    hasDebrief: z.boolean().optional(),
    needsVideoWatch: z.boolean().optional(),
    requiredSubscriptions: SubscriptionsSchema.optional(),
    levels: LessonLevelsSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  });
export type UpdateLessonConfigInput = z.infer<
  typeof updateLessonConfigInputSchema
>;

export const muxCredentialInputSchema = z.object({
  provider: z.literal('mux'),
  ...muxCredentialShape,
});
export const synthesiaCredentialInputSchema = z.object({
  provider: z.literal('synthesia'),
  apiKey: z.string().trim().min(1),
});
export const saveCredentialInputSchema = z.discriminatedUnion('provider', [
  muxCredentialInputSchema,
  synthesiaCredentialInputSchema,
]);
export type SaveCredentialInput = z.infer<typeof saveCredentialInputSchema>;

/** Client-safe summary — never includes secrets. */
export const credentialSummarySchema = z.object({
  provider: providerIdSchema,
  configured: z.literal(true),
  display: z.record(z.string(), z.unknown()),
  lastValidatedAt: z.coerce.date().nullable(),
});
export type CredentialSummary = z.infer<typeof credentialSummarySchema>;

export const setLessonVideoInputSchema = z.object({
  provider: providerIdSchema,
  ref: z.string().trim().min(1),
  ...contentVersion,
});
export type SetLessonVideoInput = z.infer<typeof setLessonVideoInputSchema>;

export const setLessonAlternateVideoInputSchema =
  OtherVideoIdSchema.extend(contentVersion);
export type SetLessonAlternateVideoInput = z.infer<
  typeof setLessonAlternateVideoInputSchema
>;
export const removeLessonAlternateVideoInputSchema = z.object({
  lang: alternateLangSchema,
  ...contentVersion,
});
export type RemoveLessonAlternateVideoInput = z.infer<
  typeof removeLessonAlternateVideoInputSchema
>;

/** A resolved, playable video. Mirrors `Playback` in `#/lib/video-providers/resolve.server`. */
export const lessonPlaybackReadySchema = z.object({
  status: z.literal('ready'),
  url: z.string().url(),
  kind: z.enum(['hls', 'file']),
  /** Seconds the URL stays valid from when it was resolved — a TTL, not a timestamp. */
  expiresInSeconds: z.number().nonnegative().nullable(),
  poster: z.string().nullable(),
  captions: z.object({ vtt: z.string() }).nullable(),
  /** Only the opening plays (a free seat on a paid lesson). See `Playback`. */
  preview: z
    .object({
      seconds: z.number().positive(),
      fullDurationSeconds: z.number().positive().nullable(),
    })
    .optional(),
});

/** A video the provider holds but cannot serve yet. Mirrors `PlaybackPending`. */
export const lessonPlaybackPendingSchema = z.object({
  status: z.enum(['rendering', 'failed']),
});

/**
 * Discriminated on `status` so an unrecognized value fails loudly (parse
 * error) instead of silently matching whichever branch happens to accept a
 * partial shape — a plain `z.union` would do the latter.
 */
export const lessonPlaybackSchema = z.discriminatedUnion('status', [
  lessonPlaybackReadySchema,
  lessonPlaybackPendingSchema,
]);
export type LessonPlayback = z.infer<typeof lessonPlaybackSchema>;

export const lessonCaptionsSchema = z.object({
  status: z.enum([
    'generating',
    'ready',
    'failed',
    'unsupported',
    'none',
    'no_token',
    'not_mux',
  ]),
  error: z.string().nullable(),
  lang: videoLangSchema,
});
export type LessonCaptions = z.infer<typeof lessonCaptionsSchema>;

const playbackLanguageFields = {
  lang: videoLangSchema,
  languages: z.array(videoLangSchema).min(1),
};

/**
 * The playback route body, learner and admin preview alike: playback plus
 * which language it is and which the lesson offers.
 */
export const learnerPlaybackSchema = z.discriminatedUnion('status', [
  lessonPlaybackReadySchema.extend(playbackLanguageFields),
  lessonPlaybackPendingSchema.extend(playbackLanguageFields),
]);
export type LearnerPlayback = z.infer<typeof learnerPlaybackSchema>;

/**
 * Hostnames a news source URL may not point at.
 *
 * The scraper will fetch this URL server-side, months from now, with no code
 * review sitting between the admin's write and that request. Rejecting
 * loopback / private / link-local targets at write time keeps a stored SSRF
 * payload from waiting in the table for a fetcher that does not exist yet.
 * The scraper should still defend itself when it lands; this is the cheap half.
 */
const isBlockedNewsHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/^\[|]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1' || host === '0.0.0.0') return true;
  // IPv4 literals only — a DNS name that resolves to a private address is not
  // catchable here, and belongs to the fetcher's own guard.
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
};

export const newsSourceUrlSchema = z
  .string()
  .trim()
  .min(1, 'URL is required')
  .max(2048)
  .superRefine((value, ctx) => {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Enter a valid URL' });
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      ctx.addIssue({
        code: 'custom',
        message: 'URL must start with http or https',
      });
      return;
    }
    if (isBlockedNewsHost(parsed.hostname)) {
      ctx.addIssue({
        code: 'custom',
        message: 'That address is not reachable from the server',
      });
    }
  });

/** A news source row as delivered over JSON, scoped to one course. */
export const newsSourceSchema = z.object({
  id: z.number(),
  courseId: z.number(),
  name: z.string(),
  url: z.string(),
  imageUrlAvif: z.string().nullable(),
  imageUrlWebp: z.string().nullable(),
  /**
   * A ready-made logo (usually SVG), used only when no AVIF/WebP pair exists.
   * Set by the migration from `airmanship-web`, never by the admin form — an
   * uploaded logo takes precedence rather than replacing this.
   */
  imageUrl: z.string().nullable(),
  tintColor: z.string().nullable(),
  active: z.boolean(),
  rank: z.coerce.number(),
});
export type NewsSource = z.infer<typeof newsSourceSchema>;

/** Hex color, 3 or 6 digits. Free-form beyond that — see the ledger's risks. */
const tintColorSchema = z.preprocess(
  (v) => (v === '' ? undefined : v),
  z
    .string()
    .trim()
    .regex(
      /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/,
      'Use a hex color like #1B4D3E',
    )
    .optional(),
);

/** POST body for creating a news source inside a course. */
export const createNewsSourceInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(200),
  url: newsSourceUrlSchema,
  // Set programmatically by the image upload flow (never user-typed).
  imageUrlAvif: z.string().url().optional(),
  imageUrlWebp: z.string().url().optional(),
  tintColor: tintColorSchema,
});
export type CreateNewsSourceInput = z.infer<typeof createNewsSourceInputSchema>;

/** PATCH body for a news source. Same fields as create, plus the active flag. */
export const updateNewsSourceInputSchema = createNewsSourceInputSchema.extend({
  active: z.boolean().optional(),
});
export type UpdateNewsSourceInput = z.infer<typeof updateNewsSourceInputSchema>;

/**
 * Move a source between two neighbours in its course's ordering. Both null is
 * rejected: the target position would be undefined.
 */
export const reorderNewsSourceInputSchema = z
  .object({
    prevSourceId: z.number().int().positive().nullable(),
    nextSourceId: z.number().int().positive().nullable(),
  })
  .refine((v) => v.prevSourceId !== null || v.nextSourceId !== null, {
    message: 'At least one neighbor is required',
  });
export type ReorderNewsSourceInput = z.infer<
  typeof reorderNewsSourceInputSchema
>;

/** Body of a 502 from the video-playback route — `code` is what the UI branches on. */
export const playbackErrorSchema = z.object({
  error: z.string(),
  code: z.enum(PLAYBACK_FAILURE_CODES),
});

/**
 * Persona content as the editor posts it. Mirrors `PersonaSchema` but with
 * every field explicitly optional: the editor autosaves whatever has been
 * typed so far, and a blank field is meaningful — it means "fall back to the
 * prompt's built-in default for this field".
 */
export const personaContentInputSchema = z.object({
  basicInfo: z.string().max(20_000).default(''),
  mission: z.string().max(20_000).default(''),
  goal: z.string().max(20_000).default(''),
  communicationStyle: z.string().max(20_000).default(''),
  quotes: z.array(z.string().max(2_000)).max(500).default([]),
  coreDirective: z.string().max(20_000).default(''),
  howToAnswer: z.string().max(20_000).default(''),
});
export type PersonaContentInput = z.infer<typeof personaContentInputSchema>;

/** POST body for creating a persona. Only the label is required. */
export const createPersonaInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
});
export type CreatePersonaInput = z.infer<typeof createPersonaInputSchema>;

/** PATCH body for a persona — rename only; content goes through the draft. */
export const renamePersonaInputSchema = createPersonaInputSchema;

/** PUT body for the org default, and for a course's persona selection. */
export const personaSelectionInputSchema = z.object({
  personaId: z.number().int().positive().nullable(),
});
export type PersonaSelectionInput = z.infer<typeof personaSelectionInputSchema>;

/** A persona as GET /api/admin/personas delivers it (dates as ISO strings). */
export const adminPersonaSchema = z.object({
  id: z.number(),
  name: z.string(),
  content: personaContentInputSchema,
  /** `null` means no unpublished changes — the Draft badge's only source. */
  draftContent: personaContentInputSchema.nullable(),
  /** False until published once; gates assignment to a course or org default. */
  isPublished: z.boolean(),
  isOrgDefault: z.boolean(),
  /** Names of courses in this org currently pinned to this persona. */
  usedByCourses: z.array(z.string()),
  updatedAt: z.string(),
});
export type AdminPersona = z.infer<typeof adminPersonaSchema>;

/** GET /api/admin/courses/:id/persona. */
export const coursePersonaSelectionSchema = z.object({
  linked: z.boolean(),
  personaId: z.number().nullable(),
});
export type CoursePersonaSelection = z.infer<
  typeof coursePersonaSelectionSchema
>;

/** Superuser. Bypasses every permission check; only an owner may grant roles. */
export const OWNER_ROLE = 'owner';

export const SUBJECT_EXPERT_ROLE = 'subject-expert';
export const COURSE_MANAGER_ROLE = 'course-manager';

/**
 * Roles that mean something only in the context of one course.
 *
 * The stored name is `subject-expert`, not `SME`: `src/ai/prompts/viper7.ts`
 * special-cases the literal string "SME" in a clause written before any such
 * role existed, and a role name should not silently change what an AI is told.
 * The acronym people actually use lives in ROLE_LABELS.
 */
export const COURSE_SCOPED_ROLES = [
  SUBJECT_EXPERT_ROLE,
  COURSE_MANAGER_ROLE,
] as const;
export type CourseScopedRole = (typeof COURSE_SCOPED_ROLES)[number];

/**
 * Roles that mean NOTHING when held globally.
 *
 * A subject expert's authority comes from the discipline they were appointed
 * to, never from a row in `user_roles`. Held globally the role would union
 * into `requireScopedPermission` and grant `content:*` on every discipline and
 * every course at once — the exact opposite of "an expert of this subject",
 * and it would make the discipline roster decorative for anyone holding it.
 *
 * Enforced in two places, on purpose. `putUserRoleHandler` refuses to assign
 * one, so no new global row can appear; and `requireScopedPermission` filters
 * them out of the global list, so any row that already exists grants nothing.
 * The second is what makes the invariant true rather than merely intended —
 * without it the rule would hold only for accounts touched after this change.
 *
 * `course-manager` is deliberately NOT here. It is course-scoped in the same
 * way, but nothing has asked for that to change and removing its global
 * meaning would silently withdraw structure authority from anyone holding it
 * today.
 */
export const SCOPE_ONLY_ROLES = [SUBJECT_EXPERT_ROLE] as const;

export function isScopeOnlyRole(name: string): boolean {
  return (SCOPE_ONLY_ROLES as readonly string[]).includes(name);
}

export function isCourseScopedRole(name: string): name is CourseScopedRole {
  return (COURSE_SCOPED_ROLES as readonly string[]).includes(name);
}

/**
 * The shortest search the course-staff person picker may send.
 *
 * Here rather than in the route because both the browser (which stops the
 * request) and the handler (which refuses it) need the same number, and the
 * route module imports the database layer.
 */
export const STAFF_CANDIDATE_MIN_QUERY = 2;

/** PUT/DELETE body for assigning or removing course staff. */
export const setCourseStaffInputSchema = z
  .object({
    userId: z.string().min(1),
    role: z.enum(COURSE_SCOPED_ROLES),
  })
  .strict();
export type SetCourseStaffInput = z.infer<typeof setCourseStaffInputSchema>;

/**
 * Roles that satisfy the existing admin gates.
 *
 * `owner` is a superuser, so it must pass everything `admin` passes — widening
 * the check in one place keeps the 34 content routes untouched and avoids
 * giving owners a duplicate `admin` row, where revoking one would silently
 * strip access from someone still reading as owner.
 */
export function hasAdminAccess(roles: string[]): boolean {
  return roles.includes(ADMIN_ROLE) || roles.includes(OWNER_ROLE);
}

/**
 * Entities that permissions are expressed over. `enrolment` is separate from
 * `user` on purpose: assigning a course is the day-to-day delegated task,
 * while editing profiles is not, and they should be grantable independently.
 *
 * `level` is separate from `enrolment` on purpose: enrolling grants access to a
 * course, while setting a level changes which lessons inside it a pilot can
 * see — and, because the automatic path only writes upward, it is the only
 * correction mechanism in the system. Folding it into an existing entity would
 * grant that power silently to everyone who already holds it.
 *
 * `course` is org-level: creating and deleting courses is a university act, and
 * a course-scoped role cannot create the course it would be scoped to.
 *
 * `structure`, `content` and `staff` are per-course — checked against
 * `course_staff`, not against a global role. They are separate entities because
 * a course manager prepares the scaffolding (modules, lessons, ordering, level
 * tags) while a subject expert owns the substance (material, video, quiz,
 * debrief). Folding them together would give an assistant authority over the
 * syllabus.
 */
export const PERMISSION_ENTITIES = [
  'user',
  'enrolment',
  'level',
  'course',
  'structure',
  'content',
  'staff',
] as const;
export type PermissionEntity = (typeof PERMISSION_ENTITIES)[number];

export const PERMISSION_ACTIONS = [
  'create',
  'read',
  'update',
  'delete',
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

/**
 * Only the combinations that have an endpoint behind them.
 *
 * `user:delete` is deferred (account deletion is the most destructive thing in
 * the app and shouldn't ship alongside the system that guards it), and
 * `enrolment:update` is meaningless — a subscription row has nothing to edit.
 * A checkbox that enforces nothing is a dead field at the permission layer.
 */
export const GRANTABLE_PERMISSIONS: Record<
  PermissionEntity,
  readonly PermissionAction[]
> = {
  user: ['read', 'create', 'update'],
  enrolment: ['read', 'create', 'delete'],
  level: ['read', 'update'],
  course: ['read', 'create', 'update', 'delete'],
  structure: ['read', 'create', 'update', 'delete'],
  content: ['read', 'create', 'update', 'delete'],
  staff: ['read', 'create', 'delete'],
};

/** Entities resolved against `course_staff` rather than a global role. */
export const COURSE_SCOPED_ENTITIES = [
  'structure',
  'content',
  'staff',
] as const;
export type CourseScopedEntity = (typeof COURSE_SCOPED_ENTITIES)[number];

export function isCourseScopedEntity(
  entity: PermissionEntity,
): entity is CourseScopedEntity {
  return (COURSE_SCOPED_ENTITIES as readonly string[]).includes(entity);
}

/**
 * Entities resolved against `discipline_staff` rather than a global role or
 * `course_staff`. Only `content`: a lesson's discipline is the one dimension
 * its authorship follows (see `requireDisciplinePermission`); a course's
 * `structure` and `staff` remain assembly concerns, scoped to the course
 * doing the assembling, not to any lesson's discipline.
 */
/**
 * The scoped entities an ADMIN passes without holding a grant.
 *
 * RBAC rule 3 in its own words: an admin may CRUD every lesson and every
 * course's structure. That is `content` and `structure` — and NOT `staff`.
 *
 * The distinction is load-bearing rather than pedantic. `staff` decides who
 * may appoint and dismiss course staff, and `courses.$courseId.staff.ts`
 * re-reads `actor.permissions` after the guard to build the assignable-roles
 * list — a set the bypass deliberately does not widen. An admin admitted to
 * `staff` by bypass therefore passes the guard and then gets an empty list,
 * so the write answers 403 while the read serves every course's roster. The
 * guard and the thing it guards would disagree.
 *
 * Listing the entities rather than bypassing every scoped one also means a
 * scoped entity added later is refused by default, and someone has to decide
 * to add it here.
 */
export const ADMIN_BYPASS_ENTITIES = ['structure', 'content'] as const;

export function isAdminBypassEntity(entity: PermissionEntity): boolean {
  return (ADMIN_BYPASS_ENTITIES as readonly string[]).includes(entity);
}

export const DISCIPLINE_SCOPED_ENTITIES = ['content'] as const;
export type DisciplineScopedEntity =
  (typeof DISCIPLINE_SCOPED_ENTITIES)[number];

export function isDisciplineScopedEntity(
  entity: PermissionEntity,
): entity is DisciplineScopedEntity {
  return (DISCIPLINE_SCOPED_ENTITIES as readonly string[]).includes(entity);
}

export const permissionSchema = z.object({
  entity: z.enum(PERMISSION_ENTITIES),
  action: z.enum(PERMISSION_ACTIONS),
});
export type Permission = z.infer<typeof permissionSchema>;

/** Wire format: "entity:action", e.g. "enrolment:create". */
export function permissionKey(entity: string, action: string): string {
  return `${entity}:${action}`;
}

/**
 * Profile fields an admin may edit.
 *
 * Everything on the profile except `email` — a separate column from the auth
 * record that governs sign-in, so editing it only creates drift — and
 * `associateNumber`, which comes from a counter rather than free text.
 * `pilotLicenses` is omitted for now: it is a nested array whose editor is a
 * feature of its own, and no admin surface asks for it yet.
 */
export const updateUserProfileInputSchema = z.object({
  firstName: z.string().trim().max(100).nullable().optional(),
  lastName: z.string().trim().max(100).nullable().optional(),
  callSign: z.string().trim().max(100).nullable().optional(),
  phoneNumber: z.string().trim().max(100).nullable().optional(),
  age: z.number().int().min(0).max(150).nullable().optional(),
  gender: z.enum(['M', 'F']).nullable().optional(),
  uasLicenseCountry: z.string().trim().length(3).nullable().optional(),
  uasWeightClass: z.string().trim().max(50).nullable().optional(),
});
export type UpdateUserProfileInput = z.infer<
  typeof updateUserProfileInputSchema
>;

/**
 * `message` is required and non-empty because it is shown to the pilot. `note`
 * is admin-only. Two fields so neither audience reads a sentence written for
 * the other.
 */
export const setUserLevelInputSchema = z
  .object({
    courseId: z.number().int().positive(),
    /** `'none'` takes the pilot's level away (the roster's "–"). */
    level: StoredUserLevelSchema,
    message: z.string().trim().min(1, 'A message for the pilot is required'),
    note: z.string().trim().optional(),
  })
  .strict();
export type SetUserLevelInput = z.infer<typeof setUserLevelInputSchema>;

/** POST body for pre-assigning a course to an email with no account yet. */
export const addPendingEnrolmentInputSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address'),
  courseIds: z.array(z.number().int().positive()).min(1, 'Pick a course'),
});
export type AddPendingEnrolmentInput = z.infer<
  typeof addPendingEnrolmentInputSchema
>;

/** PUT body for granting/revoking a course on an existing account. */
export const setEnrolmentInputSchema = z.object({
  courseId: z.number().int().positive(),
  granted: z.boolean(),
});

/** PUT body for granting/revoking a role. Owner-only at the route layer. */
export const setUserRoleInputSchema = z.object({
  role: z.string().trim().min(1),
  granted: z.boolean(),
});

/** PUT body for the role permission grid. Owner-only. */
export const setRolePermissionInputSchema = z.object({
  role: z.string().trim().min(1),
  entity: z.enum(PERMISSION_ENTITIES),
  action: z.enum(PERMISSION_ACTIONS),
  granted: z.boolean(),
});

/** A user row as GET /api/admin/users delivers it. */
export const adminUserSchema = z.object({
  profileId: z.number(),
  userId: z.string(),
  email: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  callSign: z.string().nullable(),
  phoneNumber: z.string().nullable(),
  roles: z.array(z.string()),
  courses: z.array(z.object({ id: z.number(), name: z.string() })),
  /** Current level per course id. Absent for a course with no rows. */
  levels: z.record(z.coerce.number(), UserLevelSchema),
  createdAt: z.string(),
});
export type AdminUserRow = z.infer<typeof adminUserSchema>;

/** Someone pre-assigned courses who has never signed in. */
export const pendingPersonSchema = z.object({
  email: z.string(),
  addedAt: z.string(),
  courses: z.array(z.object({ id: z.number(), name: z.string() })),
});
export type PendingPersonRow = z.infer<typeof pendingPersonSchema>;

export const adminUsersResponseSchema = z.object({
  users: z.array(adminUserSchema),
  pending: z.array(pendingPersonSchema),
});

/**
 * Client-side permission check. `'*'` is the owner's wildcard.
 *
 * Mirrors the server's `hasPermission`, but takes the serialised array that
 * router context carries rather than a Set.
 */
export function hasPermissionKey(
  permissions: string[],
  entity: PermissionEntity,
  action: PermissionAction,
): boolean {
  return (
    permissions.includes('*') ||
    permissions.includes(permissionKey(entity, action))
  );
}

/**
 * The client-side mirror of `requirePermission` — grant AND admin floor.
 *
 * `hasPermissionKey` alone is a pure grant check, and every endpoint behind an
 * org-level entity routes through `requirePermission`, which refuses anyone
 * who is not admin or owner BEFORE it looks at a grant. A flag built from the
 * grant alone is therefore more permissive than the endpoint it stands for,
 * and the gap is reachable through the shipped UI: `course` is not a
 * course-scoped entity, so an owner can tick "Courses → Add" for
 * `subject-expert` in the permission grid, and that SME is then shown a "New
 * course" button that answers 403 every time.
 *
 * Use this for anything guarded by `requirePermission`. Course- and
 * discipline-scoped questions are a different shape entirely — the router
 * context cannot answer them for a particular course, which is why those
 * controls are offered and refused server-side instead.
 */
export function hasOrgPermission(
  roles: string[],
  permissions: string[],
  entity: PermissionEntity,
  action: PermissionAction,
): boolean {
  return hasAdminAccess(roles) && hasPermissionKey(permissions, entity, action);
}

/**
 * A lesson as the org library shows it: the working copy. Its gates are
 * carried for the card drawn the instant it is dropped (see `levels` below).
 */
export const libraryLessonSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  /** A lesson counts as configured once it has a video — same rule as `boardLessonSchema`. */
  isConfigured: z.boolean(),
  /** What a course starts from (`lessonVisible`), for the card drawn on a drop. */
  isAvailable: z.boolean(),
  /**
   * How many distinct courses teach this lesson. Drives the "in N courses"
   * badge — a cross-reference, not a status, so it never dims the card: a
   * lesson can be in the 2-Week and not the Mini.
   */
  courseCount: z.number(),
  /**
   * The courses teaching this lesson, ascending — `courseCount` is their
   * length. The library's lesson dialog signs its video preview with the
   * FIRST of them: playback URLs are signed by a course's provider
   * credentials, and an org-owned lesson has no course of its own to ask.
   * Empty for a lesson placed nowhere yet — the dialog then saves the video
   * ref without a preview.
   */
  courseIds: z.array(z.number()),
  /**
   * Which provider hosts the lesson's video, or null when it has none. The
   * NAME only — the library's lesson dialog labels the current video with
   * it. The ref stays server-side, as on the editor board: a bare Mux ref is
   * streamable, and no card needs it.
   */
  videoProvider: providerIdSchema.nullable(),
  /**
   * The discipline module this lesson is filed in, or null for its
   * discipline's Untitled group. Library furniture only — never a course
   * concept, never sent to a learner.
   */
  disciplineModuleId: z.number().nullable(),
  /**
   * The lesson's own gates, carried so the card the editor draws the INSTANT
   * a lesson is dropped can show the real chips.
   *
   * They were invented (`levels: []`, free, no debrief, no watch) while the
   * placement was optimistic, on the belief that this pane drew no quickshot
   * — it does. A paid, level-gated lesson therefore landed showing "Free" and
   * an empty level chip and flipped a few hundred ms later, which is the
   * flicker the optimistic card exists to avoid.
   *
   * `quizQuestionCount` is deliberately NOT here: it feeds only the debrief
   * warning's tooltip text, never a chip's state, and would cost the library
   * query a per-lesson count.
   */
  levels: LessonLevelsSchema,
  requiredSubscriptions: SubscriptionsSchema,
  hasDebrief: z.boolean(),
  needsVideoWatch: z.boolean(),
  version: z.string(),
});
export type LibraryLesson = z.infer<typeof libraryLessonSchema>;

/** One box on a discipline's shelf: a named, ordered group of its lessons. */
export const libraryDisciplineModuleSchema = z.object({
  id: z.number(),
  name: z.string(),
  rank: z.number(),
  lessons: z.array(libraryLessonSchema),
});
export type LibraryDisciplineModule = z.infer<
  typeof libraryDisciplineModuleSchema
>;

/** One discipline column of the library, with its lessons grouped by module. */
export const libraryDisciplineSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  /** In rank order. */
  modules: z.array(libraryDisciplineModuleSchema),
  /**
   * Lessons in this discipline that sit in no module — where every lesson
   * starts. Not to be confused with the org-level `untitled` below (lessons
   * with no discipline at all).
   */
  untitled: z.array(libraryLessonSchema),
});
export type LibraryDiscipline = z.infer<typeof libraryDisciplineSchema>;

/**
 * Every lesson in a discipline, in display order: each module's lessons in
 * module order, then Untitled. The ONE definition — the flat `lessons`
 * list was removed so the pane and the drop resolver cannot disagree about
 * membership.
 */
export function disciplineLessons<L>(discipline: {
  modules: ReadonlyArray<{ lessons: ReadonlyArray<L> }>;
  untitled: ReadonlyArray<L>;
}): L[] {
  return [
    ...discipline.modules.flatMap((m) => [...m.lessons]),
    ...discipline.untitled,
  ];
}

/**
 * The whole org's library: one column per discipline, plus a leftmost
 * "Untitled" column for lessons with no discipline assigned yet.
 */
export const orgLibrarySchema = z.object({
  disciplines: z.array(libraryDisciplineSchema),
  /**
   * Lessons with `disciplineId IS NULL`, rendered as the leftmost "Untitled"
   * column — not a synthetic discipline row, so it never collides with a
   * real discipline named "Untitled".
   */
  untitled: z.array(libraryLessonSchema),
});
export type OrgLibrary = z.infer<typeof orgLibrarySchema>;

/**
 * The editor board's lesson: `boardLessonSchema` MINUS every video-identifying
 * field.
 *
 * `/api/admin/editor` returns every course in the org to every caller with
 * standing on the teaching side — a discipline SME staffing no course
 * included. `videoRef` must not ride along: a bare Mux ref is directly
 * streamable (`https://stream.mux.com/{ref}.m3u8`) unless every asset is
 * signed-policy-only, which is an operator setting in the Mux console this
 * code cannot verify. `src/routes/api/course/details.ts` strips the same
 * fields from the learner payload for exactly that reason; this is that rule
 * applied to the org-wide admin payload the widened guard created.
 *
 * Nothing in the editor reads either field — the pane needs names, ranks and
 * placements, and `isConfigured` already answers "does this lesson have a
 * video". `boardLessonFromLibrary` has always synthesised a linked card
 * without them.
 *
 * Omitted rather than nulled, so nothing downstream can start reading them
 * again: the fields are gone from the type, and this parse strips them from
 * any payload that still carries one, so a ref cannot reach the query cache
 * even if the server regresses. The response body is stripped server-side —
 * `toEditorCourseBoard` in `#/db/editor` — which is the half that actually
 * keeps it off the wire; this half keeps it out of the client.
 */
export const editorBoardLessonSchema = boardLessonSchema.omit({
  videoProvider: true,
  videoRef: true,
});
export type EditorBoardLesson = z.infer<typeof editorBoardLessonSchema>;

/** A module on the editor board, holding the narrowed lessons. */
export const editorBoardModuleSchema = boardModuleSchema.extend({
  lessons: z.array(editorBoardLessonSchema),
});
export type EditorBoardModule = z.infer<typeof editorBoardModuleSchema>;

/** One course's board as the editor sees it. */
export const editorCourseBoardSchema = z.object({
  course: boardCourseSchema,
  modules: z.array(editorBoardModuleSchema),
  /** The courses this one borrows from. Editor only — never in the learner payload. */
  remixes: z.array(z.object({ sourceCourseId: z.number() })),
});
export type EditorCourseBoard = z.infer<typeof editorCourseBoardSchema>;

/** The horizontal rail of course boards shown beside the library. */
export const orgEditorBoardSchema = z.array(editorCourseBoardSchema);
export type OrgEditorBoard = z.infer<typeof orgEditorBoardSchema>;

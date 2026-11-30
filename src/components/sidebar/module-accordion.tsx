import { Accordion } from '@base-ui/react/accordion';
import { MotionConfig } from 'motion/react';
import type { LessonLock } from '#/lib/lesson-gating';
import type { LessonRing } from './compute-lesson-ring';
import { ModuleItem } from './module-item';

type LessonLike = {
  slug: string;
  name: string;
  /** Open to the pilot but not required of them: no ring, says "Optional". */
  optional?: boolean;
};
type ModuleLike = {
  id: number;
  slug: string;
  name: string;
  lessons: readonly LessonLike[];
  /** Every lesson in it is optional: no ring, says "Optional". */
  optional?: boolean;
};

type ModuleAccordionProps = {
  courseSlug: string;
  modules: readonly ModuleLike[];
  openModuleSlug: string | null;
  onOpenChange: (slug: string | null) => void;
  activeLessonSlug: string | null;
  lessonPercents: Record<string, number>;
  modulePercents: Record<number, number>;
  lessonLocks: Record<string, LessonLock>;
  /** See CourseSidebarProps.lockReasonsHidden. */
  lockReasonsHidden?: boolean;
  lessonRings?: Record<string, LessonRing>;
};

export const ModuleAccordion = ({
  courseSlug,
  modules,
  openModuleSlug,
  onOpenChange,
  activeLessonSlug,
  lessonPercents,
  modulePercents,
  lessonLocks,
  lockReasonsHidden,
  lessonRings,
}: ModuleAccordionProps) => (
  <MotionConfig
    reducedMotion="user"
    transition={{ type: 'spring', bounce: 0.2, visualDuration: 0.4 }}
  >
    <Accordion.Root
      value={openModuleSlug ? [openModuleSlug] : []}
      onValueChange={(values) =>
        onOpenChange(
          typeof values[0] === 'string' ? (values[0] as string) : null,
        )
      }
      className="flex flex-col gap-sidebar-row-gap"
    >
      {modules.map((module, index) => (
        <ModuleItem
          key={module.slug}
          courseSlug={courseSlug}
          module={module}
          rank={index + 1}
          isOpen={openModuleSlug === module.slug}
          activeLessonSlug={activeLessonSlug}
          modulePercent={modulePercents[module.id] ?? 0}
          lessonPercents={lessonPercents}
          lessonLocks={lessonLocks}
          lockReasonsHidden={lockReasonsHidden}
          lessonRings={lessonRings}
        />
      ))}
    </Accordion.Root>
  </MotionConfig>
);

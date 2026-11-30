import { ArrowUpRight } from 'lucide-react';

type CourseHomePageCardProps = {
  url: string;
  siteName: string;
  title: string;
  /** Left out of the card when null. */
  description: string | null;
  /** A text-only card when null: no empty picture box. */
  imageUrl: string | null;
};

/**
 * The course's page on the marketing site, drawn like a link preview on
 * social media (user, 2026-11-30): its share image, who publishes it, its
 * title and description. The whole card is one link, opening that page in a
 * new tab. Every field arrives already filled in from its fallbacks
 * (`buildCourseCard`), so this only lays out what it is given.
 *
 * Image beside the text by default, so it fits a short player; on top when
 * the player is big enough (`.course-card` container rules in styles.css).
 * Presentational and hookless.
 */
export const CourseHomePageCard = ({
  url,
  siteName,
  title,
  description,
  imageUrl,
}: CourseHomePageCardProps) => (
  <a
    href={url}
    target="_blank"
    rel="noopener noreferrer"
    className="course-card group"
    data-has-image={imageUrl ? 'true' : 'false'}
  >
    {imageUrl ? (
      // Decorative: the card's text names it. No referrer, so the
      // marketing site is not told which lesson the learner was on.
      <img
        src={imageUrl}
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        className="course-card-image"
      />
    ) : null}
    <span className="course-card-body">
      <span className="course-card-site">{siteName}</span>
      <span className="course-card-title">{title}</span>
      {description ? (
        <span className="course-card-description">{description}</span>
      ) : null}
      <span className="course-card-cta">
        See the full course
        <ArrowUpRight className="size-4" aria-hidden="true" />
        <span className="sr-only">(opens in a new tab)</span>
      </span>
    </span>
  </a>
);

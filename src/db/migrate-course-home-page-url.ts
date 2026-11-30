import { sql } from 'drizzle-orm';
import { db } from '#/db';

/**
 * Adds `courses.home_page_url`: the course's page on the organization's
 * marketing site. Empty on every existing course.
 *
 * Run BEFORE deploying the code that reads it: every `select().from(courses)`
 * names the column, so they fail without it. The code before it never names
 * the column, so there is no hurry after.
 *
 * By hand rather than `drizzle-kit push`: push diffs the whole schema and, on
 * this database, offers to truncate `docs` because of unrelated drift.
 *
 * Re-running is a no-op.
 *
 * Usage:
 *   pnpm db:migrate-course-home-page-url
 */
export const COURSE_HOME_PAGE_URL_STATEMENTS = [
  sql`alter table "courses" add column if not exists "home_page_url" text`,
];

async function main() {
  for (const statement of COURSE_HOME_PAGE_URL_STATEMENTS) {
    await db.execute(statement);
  }
  console.log('courses.home_page_url is in place.');
  process.exit(0);
}

if (process.argv[1]?.endsWith('migrate-course-home-page-url.ts')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

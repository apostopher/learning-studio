import { drizzle } from 'drizzle-orm/node-postgres';
import { describe, expect, it, vi } from 'vitest';

// A real drizzle builder with no connection: the SQL each lookup builds is
// what Postgres would run.
vi.mock('#/db', () => ({ db: drizzle.mock() }));

import {
  explorableCourseIds,
  rosteredCourseIds,
} from '#/db/course-roster-access';
import { isSchedulableCourse } from '#/lib/flagship-course';

describe('rosteredCourseIds', () => {
  it('reads offering rosters, never the 3D Airmanship course', () => {
    const { sql, params } = rosteredCourseIds('u1').toSQL();
    expect(sql).toContain('from "offering_users"');
    expect(sql).toContain('"offering_users"."user_id" = $1');
    expect(sql).toContain('"courses"."slug" <> $2');
    expect(params).toEqual(['u1', '3d-airmanship']);
  });
});

describe('isSchedulableCourse', () => {
  it('never schedules 3D Airmanship, and schedules every other course', () => {
    expect(isSchedulableCourse('3d-airmanship')).toBe(false);
    expect(isSchedulableCourse('itps-2-week')).toBe(true);
  });
});

describe('explorableCourseIds', () => {
  // The SQL Postgres runs: courses of the user's own organizations with an
  // offering that has not ended, never 3D Airmanship (user, 2026-11-30).
  const { sql, params } = explorableCourseIds('u1').toSQL();

  it('reads offerings, not the roster: no seat is needed', () => {
    expect(sql).toContain('from "offerings"');
    expect(sql).not.toContain('offering_users');
  });

  it("is scoped to the user's own organizations", () => {
    expect(sql).toContain(
      'inner join "course_orgs" on "course_orgs"."course_id" = "offerings"."course_id"',
    );
    expect(sql).toContain(
      'inner join "user_organizations" on "user_organizations"."org_id" = "course_orgs"."org_id"',
    );
    expect(sql).toContain('"user_organizations"."user_id" = $1');
  });

  it('takes running and upcoming offerings, not ended ones', () => {
    expect(sql).toContain('"offerings"."ends_on" >= CURRENT_DATE');
  });

  it('never the 3D Airmanship course', () => {
    expect(sql).toContain('"courses"."slug" <> $2');
    expect(params).toEqual(['u1', '3d-airmanship']);
  });
});

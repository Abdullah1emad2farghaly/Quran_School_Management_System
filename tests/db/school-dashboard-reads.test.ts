/**
 * Real-database check of the READ-ONLY contracts the School Manager dashboard (0.76.0) added: Module 24 `listStartedOfSchoolOnDate` (class_sessions), Module 26
 * `listStatusesOfSessions` (attendance_records), Module 20 `listStudentsAssignedAt` (group_students), Module 19 `listActiveIdsInSchool` (students) and Module 18 `countBySchool`
 * (teachers + teacher_schools). No migration: every query uses existing columns and indexes. NOT part of `npm test`. Prerequisite: `npm run db:migrate`. Run: npm run test:db
 * Everything runs inside ONE outer transaction that is ALWAYS rolled back (random ids), so it is safe on any database.
 */
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env';
import type { TransactionContext } from '../../src/modules/00-shared-kernel/public';
import { SequelizeUnitOfWork, createSequelize, sequelizeTransactionOf } from '../../src/modules/02-database/public';
import { SequelizeTeacherRepository } from '../../src/modules/18-teachers/public';
import { SequelizeStudentRepository } from '../../src/modules/19-students/public';
import { SequelizeGroupRepository } from '../../src/modules/20-groups/public';
import { SequelizeClassSessionRepository } from '../../src/modules/24-sessions/public';
import { SequelizeAttendanceRepository } from '../../src/modules/26-attendance/public';

const sequelize = createSequelize(env.database);
const uow = new SequelizeUnitOfWork(sequelize);
const sessions = new SequelizeClassSessionRepository(sequelize);
const attendance = new SequelizeAttendanceRepository(sequelize);
const groups = new SequelizeGroupRepository(sequelize);
const students = new SequelizeStudentRepository(sequelize);
const teachers = new SequelizeTeacherRepository(sequelize);

class Rollback extends Error {}
afterAll(async () => {
  await sequelize.close();
});

type Run = (sql: string, replacements?: Record<string, unknown>) => Promise<void>;
async function inRolledBackTransaction(work: (tx: TransactionContext, run: Run) => Promise<void>): Promise<void> {
  try {
    await uow.run(async (tx) => {
      const transaction = sequelizeTransactionOf(tx) ?? null;
      await work(tx, async (sql, replacements = {}) => {
        await sequelize.query(sql, { replacements, transaction, type: QueryTypes.RAW });
      });
      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
}

let nationalIds = 0;
const nationalId = () => `7${String(Date.now() % 1e9).padStart(9, '0')}${String(++nationalIds).padStart(4, '0')}`;
const NOW = new Date('2026-12-01T08:00:00.000Z'); // 10:00 Cairo

describe('School Manager dashboard reads (real MariaDB)', () => {
  it('Module 24: sessions of ONE school on ONE business date with start <= now (CANCELLED included, with status), oldest first', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [school, other] = [randomUUID(), randomUUID()];
      const insert = (id: string, over: { school?: string; date?: string; start: string; end: string; status: string; startedAt?: string | null; completedAt?: string | null; cancelled?: boolean }) =>
        run(
          `INSERT INTO class_sessions (id, school_id, group_id, teacher_id, slot_id, occurrence_date, scheduled_start, scheduled_end, status, created_at, started_at, completed_at, cancelled_at, cancelled_by, cancel_source, cancel_reason, slot_retire_reason)
           VALUES (:id, :school, :groupId, :teacherId, UUID(), :date, :start, :end, :status, NOW(3), :startedAt, :completedAt, :cancelledAt, :cancelledBy, :source, :reason, NULL)`,
          {
            id, school: over.school ?? school, groupId: `${id.slice(0, 35)}g`, teacherId: randomUUID(), date: over.date ?? '2026-12-01', start: new Date(over.start), end: new Date(over.end), status: over.status,
            startedAt: over.startedAt ? new Date(over.startedAt) : null, completedAt: over.completedAt ? new Date(over.completedAt) : null,
            cancelledAt: over.cancelled ? NOW : null, cancelledBy: over.cancelled ? randomUUID() : null, source: over.cancelled ? 'TEACHER' : null, reason: over.cancelled ? 'سبب' : null,
          },
        );
      const ids = { completed: randomUUID(), started: randomUUID(), atNow: randomUUID(), future: randomUUID(), cancelled: randomUUID(), otherSchool: randomUUID(), yesterday: randomUUID() };
      await insert(ids.completed, { start: '2026-12-01T05:00:00Z', end: '2026-12-01T06:00:00Z', status: 'COMPLETED', startedAt: '2026-12-01T05:00:00Z', completedAt: '2026-12-01T06:00:00Z' });
      await insert(ids.started, { start: '2026-12-01T07:00:00Z', end: '2026-12-01T09:00:00Z', status: 'IN_PROGRESS', startedAt: '2026-12-01T07:00:00Z' });
      await insert(ids.atNow, { start: '2026-12-01T08:00:00Z', end: '2026-12-01T09:00:00Z', status: 'OPEN' }); // the job has not advanced it: still eligible
      await insert(ids.future, { start: '2026-12-01T09:00:00Z', end: '2026-12-01T10:00:00Z', status: 'OPEN' });
      await insert(ids.cancelled, { start: '2026-12-01T06:30:00Z', end: '2026-12-01T07:30:00Z', status: 'CANCELLED', cancelled: true });
      await insert(ids.otherSchool, { school: other, start: '2026-12-01T07:00:00Z', end: '2026-12-01T08:00:00Z', status: 'IN_PROGRESS', startedAt: '2026-12-01T07:00:00Z' });
      await insert(ids.yesterday, { date: '2026-11-30', start: '2026-11-30T07:00:00Z', end: '2026-11-30T08:00:00Z', status: 'COMPLETED', startedAt: '2026-11-30T07:00:00Z', completedAt: '2026-11-30T08:00:00Z' });

      const out = await sessions.listStartedOfSchoolOnDate(school, '2026-12-01', NOW, tx);
      expect(out.map((s) => s.id)).toEqual([ids.completed, ids.cancelled, ids.started, ids.atNow]);
      expect(out.map((s) => s.status)).toEqual(['COMPLETED', 'CANCELLED', 'IN_PROGRESS', 'OPEN']);
      expect(out[0]!.scheduledStart).toEqual(new Date('2026-12-01T05:00:00Z'));
      expect(out[0]!.groupId).toBe(`${ids.completed.slice(0, 35)}g`);
      expect(await sessions.listStartedOfSchoolOnDate(school, '2026-12-02', new Date('2026-12-01T22:30:00Z'), tx)).toEqual([]);
    });
  });

  it('Module 24: groups with an OPEN / IN_PROGRESS session (group sessionState, 0.77.0); DISTINCT groups with an IN_PROGRESS session (dashboard, 0.77.2)', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [school, other] = [randomUUID(), randomUUID()];
      const [gOpen, gProgress, gDone, gCancelled, gOther] = Array.from({ length: 5 }, () => randomUUID());
      const insert = (schoolId: string, groupId: string, status: string, date: string) =>
        run(
          `INSERT INTO class_sessions (id, school_id, group_id, teacher_id, slot_id, occurrence_date, scheduled_start, scheduled_end, status, created_at, started_at, completed_at, cancelled_at, cancelled_by, cancel_source, cancel_reason, slot_retire_reason)
           VALUES (UUID(), :schoolId, :groupId, UUID(), UUID(), :date, :start, :end, :status, NOW(3), :startedAt, :completedAt, :cancelledAt, :cancelledBy, :source, :reason, NULL)`,
          {
            schoolId, groupId, status, date, start: new Date(`${date}T07:00:00Z`), end: new Date(`${date}T08:00:00Z`),
            startedAt: status === 'IN_PROGRESS' || status === 'COMPLETED' ? new Date(`${date}T07:00:00Z`) : null,
            completedAt: status === 'COMPLETED' ? new Date(`${date}T08:00:00Z`) : null,
            cancelledAt: status === 'CANCELLED' ? NOW : null, cancelledBy: status === 'CANCELLED' ? randomUUID() : null,
            source: status === 'CANCELLED' ? 'TEACHER' : null, reason: status === 'CANCELLED' ? 'سبب' : null,
          },
        );
      await insert(school, gOpen, 'OPEN', '2026-12-01');
      await insert(school, gProgress, 'IN_PROGRESS', '2026-12-01');
      await insert(school, gDone, 'COMPLETED', '2026-12-01');
      await insert(school, gDone, 'COMPLETED', '2026-11-30');
      await insert(school, gCancelled, 'CANCELLED', '2026-12-01');
      await insert(other, gOther, 'IN_PROGRESS', '2026-12-01');
      expect((await sessions.listGroupIdsWithOpenSession([gOpen, gProgress, gDone, gCancelled, randomUUID()], tx)).sort()).toEqual([gOpen, gProgress].sort());
      expect(await sessions.listGroupIdsWithOpenSession([], tx)).toEqual([]);
      // IN_PROGRESS only: gProgress (two IN_PROGRESS rows and an OPEN one) counts once; gOpen (OPEN only), gDone, gCancelled do not
      await insert(school, gProgress, 'IN_PROGRESS', '2026-11-30');
      await insert(school, gProgress, 'OPEN', '2026-12-02');
      expect(await sessions.countGroupsWithSessionInProgressOfSchool(school, tx)).toBe(1);
      expect(await sessions.countGroupsWithSessionInProgressOfSchool(other, tx)).toBe(1);
      expect(await sessions.countGroupsWithSessionInProgressOfSchool(randomUUID(), tx)).toBe(0);
    });
  });

  it('Module 26: the current status of every persisted record of the given sessions (Teacher and students); nothing for other sessions or an empty list', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [s1, s2, s3, teacher, a, b, c] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const rec = (sessionId: string, type: string, subjectId: string, status: string) =>
        run(
          `INSERT INTO attendance_records (id, session_id, school_id, group_id, subject_type, subject_id, status, occurrence_date, scheduled_start, recorded_by, recorded_by_role, recorded_at, updated_by, updated_by_role, updated_at)
           VALUES (UUID(), :sessionId, UUID(), UUID(), :type, :subjectId, :status, '2026-12-01', NOW(3), UUID(), 'SCHOOL_MANAGER', NOW(3), UUID(), 'SCHOOL_MANAGER', NOW(3))`,
          { sessionId, type, subjectId, status },
        );
      await rec(s1, 'TEACHER', teacher, 'PRESENT');
      await rec(s1, 'STUDENT', a, 'ABSENT');
      await rec(s2, 'STUDENT', b, 'PRESENT');
      await rec(s3, 'STUDENT', c, 'PRESENT');
      const out = await attendance.listStatusesOfSessions([s1, s2, s1], tx);
      expect(out.map((r) => `${r.sessionId}:${r.subjectType}:${r.subjectId}:${r.status}`).sort()).toEqual([`${s1}:STUDENT:${a}:ABSENT`, `${s1}:TEACHER:${teacher}:PRESENT`, `${s2}:STUDENT:${b}:PRESENT`].sort());
      expect(await attendance.listStatusesOfSessions([], tx)).toEqual([]);
    });
  });

  it('Module 20: the students in each group at each instant (assigned at or before it, not unassigned at or before it), per point', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [school, org, actor, gA, gB] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      for (const [id, name] of [[gA, 'حلقة أ'], [gB, 'حلقة ب']] as const) {
        await run(
          `INSERT INTO school_groups (id, school_id, organization_id, name, name_key, teacher_id, learning_mode, progression, starting_surah, status, active, created_by, version, created_at, updated_at)
           VALUES (:id, :school, :org, :name, :name, NULL, 'GROUP', 'FORWARD', 78, 'ACTIVE', 1, :actor, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          { id, school, org, name, actor },
        );
      }
      const assign = (groupId: string, student: string, assignedAt: string, unassignedAt: string | null) =>
        run(
          `INSERT INTO group_students (id, group_id, student_id, school_id, organization_id, assigned_at, assigned_by, unassigned_at, unassigned_by, end_reason, active)
           VALUES (:id, :groupId, :student, :school, :org, :assignedAt, :actor, :unassignedAt, :unassignedBy, :endReason, :active)`,
          { id: randomUUID(), groupId, student, school, org, actor, assignedAt: new Date(assignedAt), unassignedAt: unassignedAt ? new Date(unassignedAt) : null, unassignedBy: unassignedAt ? actor : null, endReason: unassignedAt ? 'MOVED' : null, active: unassignedAt ? null : 1 },
        );
      const [open, endedBefore, endedAtStart, endedAfter, atStart, after, inB] = Array.from({ length: 7 }, () => randomUUID());
      await assign(gA, open, '2026-11-01T00:00:00Z', null);
      await assign(gA, endedBefore, '2026-11-01T00:00:00Z', '2026-12-01T06:59:59Z');
      await assign(gA, endedAtStart, '2026-11-01T00:00:00Z', '2026-12-01T07:00:00Z');
      await assign(gA, endedAfter, '2026-11-01T00:00:00Z', '2026-12-01T07:30:00Z');
      await assign(gA, atStart, '2026-12-01T07:00:00Z', null);
      await assign(gA, after, '2026-12-01T07:00:01Z', null);
      await assign(gB, inB, '2026-11-01T00:00:00Z', null);

      const start = new Date('2026-12-01T07:00:00Z');
      const out = await groups.listStudentsAssignedAt([{ groupId: gA, at: start }, { groupId: gB, at: new Date('2026-12-01T09:00:00Z') }], tx);
      expect(out.filter((r) => r.groupId === gA).map((r) => r.studentId).sort()).toEqual([open, endedAfter, atStart].sort());
      expect(out.filter((r) => r.groupId === gB).map((r) => r.studentId)).toEqual([inB]);
      expect(out.find((r) => r.groupId === gA)!.at).toEqual(start);
      expect(await groups.listStudentsAssignedAt([], tx)).toEqual([]);
    });
  });

  it('Module 19: the given ids that belong to the school AND are ACTIVE; Module 18: COUNT of Teachers with an ACTIVE link to the school', async () => {
    await inRolledBackTransaction(async (tx, run) => {
      const [school, other, org, parent, actor] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const student = async (schoolId: string, status: string) => {
        const id = randomUUID();
        await run(
          `INSERT INTO students (id, school_id, organization_id, parent_id, full_name, national_id, join_date, status, created_by, version, created_at, updated_at)
           VALUES (:id, :schoolId, :org, :parent, 'عمر أحمد محمد', :nationalId, '2026-09-01', :status, :actor, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
          { id, schoolId, org, parent, nationalId: nationalId(), status, actor },
        );
        return id;
      };
      const active = await student(school, 'ACTIVE');
      const inactive = await student(school, 'INACTIVE');
      const archived = await student(school, 'ARCHIVED');
      const elsewhere = await student(other, 'ACTIVE');
      expect(await students.listActiveIdsInSchool(school, [active, inactive, archived, elsewhere, randomUUID(), active], tx)).toEqual([active]);
      expect(await students.listActiveIdsInSchool(school, [], tx)).toEqual([]);

      const teacher = async (links: Array<{ schoolId: string; active: boolean }>) => {
        const id = randomUUID();
        await run(`INSERT INTO teachers (id, user_id, organization_id, created_by, version, created_at, updated_at) VALUES (:id, :userId, :org, :by, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`, { id, userId: randomUUID(), org, by: actor });
        for (const link of links) {
          await run(
            `INSERT INTO teacher_schools (id, teacher_id, school_id, linked_at, linked_by, unlinked_at, unlinked_by, active, version, created_at, updated_at)
             VALUES (UUID(), :id, :schoolId, UTC_TIMESTAMP(3), :by, :unlinkedAt, :unlinkedBy, :active, 1, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
            { id, schoolId: link.schoolId, by: actor, unlinkedAt: link.active ? null : new Date(), unlinkedBy: link.active ? null : actor, active: link.active ? 1 : null },
          );
        }
      };
      await teacher([{ schoolId: school, active: true }]);
      await teacher([{ schoolId: school, active: true }, { schoolId: other, active: true }]);
      await teacher([{ schoolId: school, active: false }]); // ended link: not counted
      await teacher([{ schoolId: other, active: true }]);
      await teacher([{ schoolId: school, active: false }, { schoolId: school, active: true }]); // came back: counted once
      expect(await teachers.countBySchool(school, tx)).toBe(3);
      expect(await teachers.countBySchool(randomUUID(), tx)).toBe(0);
    });
  });
});

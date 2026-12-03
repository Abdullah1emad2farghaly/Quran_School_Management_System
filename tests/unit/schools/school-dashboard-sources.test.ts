import { describe, expect, it } from 'vitest';
import { InMemoryClassSessionRepository, type ClassSessionSnapshot } from '../../../src/modules/24-sessions/public';
import { InMemoryAttendanceRepository, type AttendanceRecordSnapshot } from '../../../src/modules/26-attendance/public';
import { InMemoryGroupRepository } from '../../../src/modules/20-groups/public';
import { coveringPeriods } from '../../../src/modules/20-groups/application/services/assignment-coverage';
import { InMemoryStudentRepository } from '../../../src/modules/19-students/public';

/**
 * 0.76.0: the additive read-only contracts the School Manager dashboard uses (Modules 20, 24, 26 and 19), on their in-memory repositories. The SQL versions are covered by
 * `tests/db/school-dashboard-reads.test.ts` (MariaDB) with the same cases.
 */

const NOW = new Date('2026-12-01T08:00:00Z'); // 10:00 Cairo
const session = (over: Partial<ClassSessionSnapshot> & { id: string }): ClassSessionSnapshot => ({
  schoolId: 'school-1',
  groupId: 'g1',
  teacherId: 't1',
  slotId: `slot-${over.id}`,
  occurrenceDate: '2026-12-01',
  scheduledStart: new Date('2026-12-01T07:00:00Z'),
  scheduledEnd: new Date('2026-12-01T08:00:00Z'),
  status: 'IN_PROGRESS',
  createdAt: new Date('2026-12-01T06:45:00Z'),
  startedAt: new Date('2026-12-01T07:00:00Z'),
  completedAt: null,
  cancelledAt: null,
  cancelledBy: null,
  cancelSource: null,
  cancelReason: null,
  slotRetireReason: null,
  ...over,
});

describe('Module 24 ClassSessionRepository.listStartedOfSchoolOnDate', () => {
  it('returns only this school, this business date, scheduled start <= now (inclusive), CANCELLED included with its status (0.77.2), oldest first', async () => {
    const repo = new InMemoryClassSessionRepository();
    const rows = [
      session({ id: 'started', scheduledStart: new Date('2026-12-01T07:00:00Z') }),
      session({ id: 'at-now', scheduledStart: NOW, status: 'OPEN', startedAt: null }), // the job has not advanced it yet: still eligible (scheduled time decides)
      session({ id: 'completed', scheduledStart: new Date('2026-12-01T05:00:00Z'), status: 'COMPLETED', completedAt: new Date('2026-12-01T06:00:00Z') }),
      session({ id: 'future', scheduledStart: new Date('2026-12-01T09:00:00Z'), status: 'OPEN', startedAt: null }),
      session({ id: 'cancelled', status: 'CANCELLED', cancelledAt: NOW, cancelledBy: 'u', cancelSource: 'TEACHER', cancelReason: 'x' }),
      session({ id: 'other-school', schoolId: 'school-2' }),
      session({ id: 'yesterday', occurrenceDate: '2026-11-30', scheduledStart: new Date('2026-11-30T07:00:00Z'), status: 'COMPLETED' }),
    ];
    for (const r of rows) repo.rows.set(r.id, r);
    const out = await repo.listStartedOfSchoolOnDate('school-1', '2026-12-01', NOW);
    expect(out.map((s) => s.id)).toEqual(['completed', 'cancelled', 'started', 'at-now']);
    expect(out[0]).toEqual({ id: 'completed', groupId: 'g1', teacherId: 't1', scheduledStart: new Date('2026-12-01T05:00:00Z'), status: 'COMPLETED' });
    expect(out.map((s) => s.status)).toEqual(['COMPLETED', 'CANCELLED', 'IN_PROGRESS', 'OPEN']);
  });
});

describe('Module 26 AttendanceRepository.listStatusesOfSessions', () => {
  const rec = (id: string, sessionId: string, subjectType: 'STUDENT' | 'TEACHER', subjectId: string, status: 'PRESENT' | 'ABSENT'): AttendanceRecordSnapshot => ({
    id, sessionId, schoolId: 'school-1', groupId: 'g1', subjectType, subjectId, status, occurrenceDate: '2026-12-01', scheduledStart: NOW,
    recordedBy: 'u', recordedByRole: 'SCHOOL_MANAGER', recordedAt: NOW, updatedBy: 'u', updatedByRole: 'SCHOOL_MANAGER', updatedAt: NOW,
  });

  it('returns the CURRENT status of every persisted record of the given sessions (Teacher and students) and nothing for other sessions; an empty list matches nothing', async () => {
    const repo = new InMemoryAttendanceRepository();
    for (const r of [rec('1', 's1', 'TEACHER', 't1', 'PRESENT'), rec('2', 's1', 'STUDENT', 'a', 'ABSENT'), rec('3', 's2', 'STUDENT', 'b', 'PRESENT'), rec('4', 's3', 'STUDENT', 'c', 'PRESENT')]) repo.rows.set(r.id, r);
    const out = await repo.listStatusesOfSessions(['s1', 's2']);
    expect(out.map((r) => `${r.sessionId}:${r.subjectType}:${r.subjectId}:${r.status}`).sort()).toEqual(['s1:STUDENT:a:ABSENT', 's1:TEACHER:t1:PRESENT', 's2:STUDENT:b:PRESENT']);
    expect(await repo.listStatusesOfSessions([])).toEqual([]);
  });
});

describe('Module 20: who was in the group at an instant (assignment history)', () => {
  const at = (iso: string) => new Date(iso).getTime();
  const periods = [
    { groupId: 'gA', studentId: 'open', from: at('2026-11-01T00:00:00Z'), to: null },
    { groupId: 'gA', studentId: 'ended-before', from: at('2026-11-01T00:00:00Z'), to: at('2026-12-01T06:59:59Z') },
    { groupId: 'gA', studentId: 'ended-at-start', from: at('2026-11-01T00:00:00Z'), to: at('2026-12-01T07:00:00Z') },
    { groupId: 'gA', studentId: 'ended-after', from: at('2026-11-01T00:00:00Z'), to: at('2026-12-01T07:30:00Z') },
    { groupId: 'gA', studentId: 'assigned-at-start', from: at('2026-12-01T07:00:00Z'), to: null },
    { groupId: 'gA', studentId: 'assigned-after', from: at('2026-12-01T07:00:01Z'), to: null },
    { groupId: 'gB', studentId: 'other-group', from: at('2026-11-01T00:00:00Z'), to: null },
    // back in gA after leaving: two periods, one row
    { groupId: 'gA', studentId: 'came-back', from: at('2026-11-01T00:00:00Z'), to: at('2026-11-15T00:00:00Z') },
    { groupId: 'gA', studentId: 'came-back', from: at('2026-11-20T00:00:00Z'), to: null },
  ];

  it('covers the instant when assigned at or before it and not unassigned at or before it; one row per point and student', () => {
    const out = coveringPeriods([{ groupId: 'gA', at: new Date('2026-12-01T07:00:00Z') }], periods);
    expect(out.map((r) => r.studentId).sort()).toEqual(['assigned-at-start', 'came-back', 'ended-after', 'open']);
    expect(out.every((r) => r.groupId === 'gA' && r.at.toISOString() === '2026-12-01T07:00:00.000Z')).toBe(true);
  });

  it('answers each point separately (two groups, two instants) and nothing for an empty list', () => {
    const out = coveringPeriods(
      [
        { groupId: 'gA', at: new Date('2026-11-16T00:00:00Z') },
        { groupId: 'gB', at: new Date('2026-12-01T07:00:00Z') },
      ],
      periods,
    );
    expect(out.map((r) => `${r.groupId}:${r.studentId}`).sort()).toEqual(['gA:ended-after', 'gA:ended-at-start', 'gA:ended-before', 'gA:open', 'gB:other-group']);
    expect(coveringPeriods([], periods)).toEqual([]);
  });

  it('the in-memory repository uses the same rule over its assignment history', async () => {
    const repo = new InMemoryGroupRepository();
    const base = { schoolId: 's', organizationId: 'o', assignedBy: 'u', unassignedBy: null, endReason: null };
    repo.assignments.push(
      { ...base, id: '1', groupId: 'gA', studentId: 'x', assignedAt: new Date('2026-11-01T00:00:00Z'), unassignedAt: null } as never,
      { ...base, id: '2', groupId: 'gA', studentId: 'y', assignedAt: new Date('2026-11-01T00:00:00Z'), unassignedAt: new Date('2026-11-30T00:00:00Z'), unassignedBy: 'u', endReason: 'UNASSIGNED' } as never,
    );
    const out = await repo.listStudentsAssignedAt([{ groupId: 'gA', at: new Date('2026-12-01T07:00:00Z') }]);
    expect(out.map((r) => r.studentId)).toEqual(['x']);
  });
});

describe('Module 19 StudentRepository.listActiveIdsInSchool', () => {
  it('keeps the ids that belong to the school AND are ACTIVE (INACTIVE, ARCHIVED, another school and unknown ids are left out)', async () => {
    const repo = new InMemoryStudentRepository();
    const row = (id: string, schoolId: string, status: string) => ({ id, schoolId, status, organizationId: 'o', parentId: 'p', fullName: 'x', nationalId: id, joinDate: '2026-01-01', createdAt: NOW, updatedAt: NOW, version: 1 });
    for (const r of [row('a', 'school-1', 'ACTIVE'), row('b', 'school-1', 'INACTIVE'), row('c', 'school-1', 'ARCHIVED'), row('d', 'school-2', 'ACTIVE')]) repo.rows.set(r.id, r as never);
    expect((await repo.listActiveIdsInSchool('school-1', ['a', 'b', 'c', 'd', 'unknown', 'a'])).sort()).toEqual(['a']);
    expect(await repo.listActiveIdsInSchool('school-1', [])).toEqual([]);
  });
});

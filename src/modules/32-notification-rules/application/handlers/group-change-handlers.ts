import type { DomainEvent } from '../../../00-shared-kernel/public';
import type { EventHandler } from '../../../06-domain-events-outbox/public';
import { GroupEventTypes, type GroupEventPayload } from '../../../20-groups/public';
import { dedupKeys } from '../../domain/value-objects/dedup-keys';
import { cleanText } from '../../domain/value-objects/message-format';
import { TEMPLATE_KEYS } from '../services/rule-templates';
import { idOf, notifyParentsOf, notifyTeacher, payloadOf, type RuleDeps } from '../services/rule-support';

/**
 * Group change notifications (approved Module 32 decision 1; §63):
 *  - GroupStudentAssigned / GroupStudentUnassigned: the Parent accounts linked to THAT student only (never a parent of another student), and the Teacher currently responsible for
 *    the group. A move is an unassignment followed by an assignment, so the parents hear about the removal from the previous group and the assignment to the new one, and each
 *    group's Teacher hears about the student leaving / joining.
 *  - 0.75.0 (owner request 2026-11-30): a MOVE made with a reason (the MOVED unassignment carries `toGroupId` and `moveReason`) gives the parents ONE notification naming
 *    the student, the group left, the group joined and the School Manager's reason; the assignment that completes the move (it carries `fromGroupId`) then tells the parents
 *    nothing more. The two Teachers are still told as before. A move event without these fields (published before 0.75.0) keeps the old two notifications.
 *  - GroupTeacherChanged: BOTH the Teacher now responsible and the previously responsible Teacher (no parent is told: no particular student is affected).
 *  - GroupArchived: the responsible Teacher (the parents are told student by student: archiving a group unassigns every student, each with its own GroupStudentUnassigned event).
 */
export function createGroupChangeHandlers(deps: RuleDeps): EventHandler[] {
  return [
    {
      name: 'notification-rules.group-student-changed',
      eventTypes: [GroupEventTypes.GROUP_STUDENT_ASSIGNED, GroupEventTypes.GROUP_STUDENT_UNASSIGNED],
      async handle(event: DomainEvent): Promise<void> {
        const p = payloadOf<GroupEventPayload>(event);
        const groupId = idOf(p.groupId);
        const studentId = idOf(p.studentId);
        if (!groupId || !studentId) return;
        const [group, student] = await Promise.all([deps.groups.find(groupId), deps.students.find(studentId)]);
        if (!group || !student) return;
        const assigned = event.eventType === GroupEventTypes.GROUP_STUDENT_ASSIGNED;
        const archivedGroup = !assigned && p.reason === 'GROUP_ARCHIVED';
        const params = { student: student.fullName, group: group.name };
        const data = { groupId: group.id, studentId: student.id };
        const teacherKey = assigned ? TEMPLATE_KEYS.groupStudentAssignedTeacher : TEMPLATE_KEYS.groupStudentUnassignedTeacher;
        const toGroupId = !assigned && p.reason === 'MOVED' ? idOf(p.toGroupId) : undefined;
        const moveReason = idOf(p.moveReason);
        if (assigned && idOf(p.fromGroupId) && moveReason) {
          // The second half of a move: the parents were already told by the MOVED unassignment (one notification per move).
          await notifyTeacher(deps, group.teacherId, teacherKey, params, data, dedupKeys.groupChange(event.eventId, 'teacher'));
          return;
        }
        const toGroup = toGroupId && moveReason ? await deps.groups.find(toGroupId) : undefined;
        if (toGroup) {
          await notifyParentsOf(
            deps,
            student,
            TEMPLATE_KEYS.groupStudentMovedParent,
            { student: student.fullName, fromGroup: group.name, toGroup: toGroup.name, reason: cleanText(moveReason, 500) },
            { groupId: group.id, fromGroupId: group.id, toGroupId: toGroup.id, studentId: student.id },
            dedupKeys.groupChange(event.eventId, 'parent'),
          );
          await notifyTeacher(deps, group.teacherId, teacherKey, params, data, dedupKeys.groupChange(event.eventId, 'teacher'));
          return;
        }
        const parentKey = assigned
          ? TEMPLATE_KEYS.groupStudentAssignedParent
          : archivedGroup
            ? TEMPLATE_KEYS.groupStudentUnassignedArchivedParent
            : TEMPLATE_KEYS.groupStudentUnassignedParent;
        await notifyParentsOf(deps, student, parentKey, params, data, dedupKeys.groupChange(event.eventId, 'parent'));
        await notifyTeacher(deps, group.teacherId, teacherKey, params, data, dedupKeys.groupChange(event.eventId, 'teacher'));
      },
    },
    {
      name: 'notification-rules.group-teacher-changed',
      eventTypes: [GroupEventTypes.GROUP_TEACHER_CHANGED],
      async handle(event: DomainEvent): Promise<void> {
        const p = payloadOf<GroupEventPayload>(event);
        const groupId = idOf(p.groupId);
        if (!groupId) return;
        const group = await deps.groups.find(groupId);
        if (!group) return;
        const newTeacherId = idOf(p.teacherId);
        const previousTeacherId = idOf(p.previousTeacherId);
        const params = { group: group.name };
        const data = { groupId: group.id };
        // BOTH Teachers are told (approved decision): the Teacher now responsible, and the Teacher who was responsible before. Either may be absent (a first assignment, or the Teacher was removed).
        await notifyTeacher(deps, newTeacherId, TEMPLATE_KEYS.groupTeacherAssigned, params, data, dedupKeys.groupChange(event.eventId, 'teacher'));
        if (previousTeacherId && previousTeacherId !== newTeacherId) {
          await notifyTeacher(deps, previousTeacherId, TEMPLATE_KEYS.groupTeacherRemoved, params, data, dedupKeys.groupChange(event.eventId, 'previous-teacher'));
        }
      },
    },
    {
      name: 'notification-rules.group-archived',
      eventTypes: [GroupEventTypes.GROUP_ARCHIVED],
      async handle(event: DomainEvent): Promise<void> {
        const groupId = idOf(payloadOf<GroupEventPayload>(event).groupId);
        if (!groupId) return;
        const group = await deps.groups.find(groupId);
        if (!group) return;
        await notifyTeacher(deps, group.teacherId, TEMPLATE_KEYS.groupArchivedTeacher, { group: group.name }, { groupId: group.id }, dedupKeys.groupChange(event.eventId, 'teacher'));
      },
    },
  ];
}

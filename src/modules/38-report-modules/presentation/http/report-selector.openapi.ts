import { listQueryParameters, ref, schema as s, type AuthorizationDoc, type ErrorDoc, type ModuleApiDoc, type OperationDoc } from '../../../04-validation-api/public';
import { STUDENT_STATUSES } from '../../../19-students/public';
import { GROUP_STATUSES } from '../../../20-groups/public';
import { SCHOOL_GROUPS_SELECTION_SPEC, SCHOOL_STUDENTS_SELECTION_SPEC } from './report-selector-routes';

const SCHOOL_ID = '9a4e7c21-6d03-4b58-8e1f-0c2d5b7a3f64';
const GROUP_ID = '3f1b2c4d-5e6a-4b7c-8d9e-0a1b2c3d4e5f';
const STUDENT_ID = '7c8d9e0f-1a2b-4c3d-8e4f-5a6b7c8d9e0f';
const TEACHER_ID = '4d5e6f70-8192-4a3b-9c4d-5e6f70819203';

const REFERENCE = 'docs/REPORT-MODULES.md (Report selectors); docs/REPORTS-CORE.md; docs/AUTHORIZATION-MATRIX.md (Report Modules 38); docs/REGION-MANAGER.md (active entity)';
const ENFORCEMENT =
  "Enforced on every request from the verified session (user, ACTIVE role and ACTIVE ENTITY, re-validated by Module 10), never from request parameters: the active role must be ORGANIZATION_MANAGER and the session must have an active organization that Module 37's reporting scope still grants (otherwise 403 REPORT_NOT_ALLOWED; a missing entity never falls back to every organization of the account). The school in the path must belong to THAT organization (otherwise 403 REPORT_SCOPE_FORBIDDEN, the same answer for a school of another organization and for an unknown id). Every query is then restricted to the school AND the active organization before filtering, searching, counting and paging. Not a Module 12 permission (reporting scope, like every report).";

const selectorAuthorization = (scope: string): AuthorizationDoc => ({
  authentication: 'required',
  roles: ['ORGANIZATION_MANAGER'],
  scope,
  enforcement: ENFORCEMENT,
  permissionId: null,
  decision: 'APPROVED',
  reference: REFERENCE,
});

const FORBIDDEN: ErrorDoc = {
  status: 403,
  codes: ['REPORT_NOT_ALLOWED', 'REPORT_SCOPE_FORBIDDEN', 'PASSWORD_CHANGE_REQUIRED'],
  description:
    'REPORT_NOT_ALLOWED: the active role is not ORGANIZATION_MANAGER, or the session has no active organization the caller still administers. REPORT_SCOPE_FORBIDDEN: the school is not a school of the active organization (or does not exist), or `filter[groupId]` is not a group of that school. PASSWORD_CHANGE_REQUIRED: the account must first change its initial password.',
};

const schoolIdParam = { schoolId: { description: 'The school. It must belong to the session\'s ACTIVE organization; it never changes the scope.', example: SCHOOL_ID, schema: s.uuid() } };

const groupSchema = s.object(
  {
    id: s.uuid({ description: 'The group id, as the reports take it (`groupId`).', example: GROUP_ID }),
    schoolId: s.uuid({ description: 'Always the requested school.', example: SCHOOL_ID }),
    name: s.string({ example: 'حلقة الفجر' }),
    status: s.string({ enum: GROUP_STATUSES, description: 'ACTIVE or ARCHIVED (an archived group is still a valid target of a historical report).' }),
    teacherId: s.uuid({ nullable: true, description: 'The group\'s CURRENT Teacher (`teacherId` of the Teacher report); null when the group has none.', example: TEACHER_ID }),
    teacherName: s.string({ nullable: true, description: 'The current Teacher\'s name (never a phone number); null when the group has none.', example: 'خالد أحمد حسن' }),
    studentsCount: s.integer({ minimum: 0, description: 'Students CURRENTLY in the group (open assignment periods); 0 when none.', example: 18 }),
  },
  ['id', 'schoolId', 'name', 'status', 'teacherId', 'teacherName', 'studentsCount'],
  { description: 'One group of the school, for choosing a report target. Nothing a report computes.' },
);

const studentSchema = s.object(
  {
    id: s.uuid({ description: 'The student id, as the reports take it (`studentId`).', example: STUDENT_ID }),
    schoolId: s.uuid({ description: 'Always the requested school.', example: SCHOOL_ID }),
    fullName: s.string({ example: 'عمر أحمد محمد' }),
    status: s.string({ enum: STUDENT_STATUSES, description: 'ACTIVE, INACTIVE or ARCHIVED: inactive and archived students are listed too (historical reports).' }),
    joinDate: s.string({ pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'The join date (`YYYY-MM-DD`); reports never count anything before it.', example: '2026-09-01' }),
    currentGroupId: s.uuid({ nullable: true, description: 'The student\'s CURRENT group in this school; null when the student has none now (for example an archived student).', example: GROUP_ID }),
    currentGroupName: s.string({ nullable: true, example: 'حلقة الفجر' }),
  },
  ['id', 'schoolId', 'fullName', 'status', 'joinDate', 'currentGroupId', 'currentGroupName'],
  { description: 'One student of the school, for choosing a report target. No National ID, Parent or address is returned.' },
);

const op = (o: OperationDoc): OperationDoc => o;

/** OpenAPI contract of `/reports/schools` (`report-selector-routes.ts`). Module 38: the report SELECTORS (not reports). */
export const reportSelectorApiDoc: ModuleApiDoc = {
  moduleId: '38',
  mountPath: '/reports/schools',
  tag: {
    name: 'Report selectors',
    description:
      'Lists an Organization Manager chooses a report target from (the groups and the students of ONE school of the session\'s active organization). They are not reports: they compute nothing and change no report. Every result is limited to the session\'s ACTIVE ENTITY.',
  },
  operations: [
    op({
      method: 'get', path: '/:schoolId/groups', operationId: 'listReportSelectorSchoolGroups', summary: 'The groups of a school of the active organization (report selector)',
      description:
        'A paginated list of the groups of the school, for choosing the `groupId` of a report. The school must belong to the organization the session acts in (`POST /auth/switch-entity`); a school of any other organization, even one the account also administers, is refused. ACTIVE and ARCHIVED groups are listed unless `filter[status]` narrows it; `search` matches part of the group name; sorted by `name` by default (`sort=name` or `createdAt`, `-` for descending). `meta.total` counts only the matching groups of that school and organization.',
      authorization: selectorAuthorization('One school of the session\'s ACTIVE organization (the school in the path).'),
      pathParams: schoolIdParam,
      query: listQueryParameters(SCHOOL_GROUPS_SELECTION_SPEC),
      success: { status: 200, description: 'A page of the school\'s groups (empty when none match).', paginated: true, data: ref('ReportSelectorGroup'), example: { id: GROUP_ID, schoolId: SCHOOL_ID, name: 'حلقة الفجر', status: 'ACTIVE', teacherId: TEACHER_ID, teacherName: 'خالد أحمد حسن', studentsCount: 18 } },
      errors: [FORBIDDEN],
    }),
    op({
      method: 'get', path: '/:schoolId/students', operationId: 'listReportSelectorSchoolStudents', summary: 'The students of a school of the active organization (report selector)',
      description:
        'A paginated list of the students of the school, for choosing the `studentId` of a report. The school must belong to the organization the session acts in. EVERY status is listed (ACTIVE, INACTIVE and ARCHIVED) unless `filter[status]` narrows it, so historical students stay selectable. `filter[groupId]` keeps only the students CURRENTLY in that group, which must be a group of the same school (otherwise 403). `search` matches part of the full name (students have no student code). Sorted by `fullName` by default (`sort=fullName`, `joinDate` or `createdAt`, `-` for descending). `meta.total` counts only the matching students of that school and organization.',
      authorization: selectorAuthorization('One school of the session\'s ACTIVE organization (the school in the path); `filter[groupId]` must be a group of that school.'),
      pathParams: schoolIdParam,
      query: listQueryParameters(SCHOOL_STUDENTS_SELECTION_SPEC),
      success: { status: 200, description: 'A page of the school\'s students (empty when none match).', paginated: true, data: ref('ReportSelectorStudent'), example: { id: STUDENT_ID, schoolId: SCHOOL_ID, fullName: 'عمر أحمد محمد', status: 'ACTIVE', joinDate: '2026-09-01', currentGroupId: GROUP_ID, currentGroupName: 'حلقة الفجر' } },
      errors: [FORBIDDEN],
    }),
  ],
  schemas: { ReportSelectorGroup: groupSchema, ReportSelectorStudent: studentSchema },
};

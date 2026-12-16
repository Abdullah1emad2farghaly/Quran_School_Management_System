import {
  SystemClock,
  buildPageResult,
  businessDateOf,
  isIsoDate,
  type Clock,
  type PageRequest,
  type PageResult,
  type TransactionContext,
  type UnitOfWork,
} from '../../../00-shared-kernel/public';
import type { OutboxService } from '../../../06-domain-events-outbox/public';
import type { ParentForStudentResolver, ParentLookup, ParentSchoolLinkLocker } from '../../../17-parents/public';
import type { SchoolLookup } from '../../../16-schools/public';
import { Student } from '../../domain/entities/student';
import { studentError } from '../../domain/errors/student-errors';
import { normalizeStudentGender } from '../../domain/value-objects/student-gender';
import { normalizeNationalId } from '../../domain/value-objects/student-national-id';
import { normalizeReason, normalizeStudentName, parseStudentRegistrationName, sameStudentFirstName, studentNameMatchesParent, studentNameWithParent } from '../../domain/value-objects/student-name';
import { LIFECYCLE, type StudentLifecycleAction, type StudentStatus } from '../../domain/value-objects/student-status';
import { toStudentDto, toStudentHistoryDto, type StudentDto, type StudentHistoryDto, type StudentScopeDto } from '../dto/student-dto';
import type { StudentRepository, StudentSortKey } from '../ports/student-repository';

/** 0.88.0 (`POST /students`): the Student with the Parent's PHONE; the Parent's three-part name is the last three parts of the Student's four-part name. */
export interface RegisterStudentWithParentInput {
  readonly schoolId: string;
  /** EXACTLY four parts (a compound name is one part): the Student's own name, then the Parent's three-part name. */
  readonly fullName: unknown;
  readonly nationalId: unknown;
  readonly gender: unknown;
  readonly joinDate?: unknown;
  /** The Parent's phone (any accepted format). */
  readonly parentPhone: unknown;
  /** Optional free-text village / locality, used ONLY when a new Parent is created here (an existing Parent's address is never changed). */
  readonly villageName?: unknown;
}

export interface StudentRegistrationResult {
  readonly student: StudentDto;
  readonly parentId: string;
  /** True when a NEW login account was created for the Parent (initial password from the phone, mandatory first-login change). */
  readonly parentAccountCreated: boolean;
  /** True when the Parent was linked to this school by this registration (a new Parent, or a Parent of the organization not linked to the school yet). */
  readonly parentLinkedToSchool: boolean;
}

export interface RegisterStudentInput {
  readonly schoolId: string;
  readonly parentId: string;
  /** At least three parts; the second and third are the Parent's first and second names. */
  readonly fullName: unknown;
  /** Exactly 14 digits, unique across the whole system. */
  readonly nationalId: unknown;
  /** REQUIRED (0.80.0): `MALE` or `FEMALE`. */
  readonly gender: unknown;
  /** YYYY-MM-DD. Optional: defaults to today's business date (Africa/Cairo). */
  readonly joinDate?: unknown;
}

/** V1: only the name, the gender and the join date can be corrected. The Parent, the school and the National ID never change. */
export interface UpdateStudentInput {
  readonly fullName?: unknown;
  readonly gender?: unknown;
  readonly joinDate?: unknown;
  /** 0.81.0: a corrected National ID (14 digits, unique in the whole system); a change needs `reason`. */
  readonly nationalId?: unknown;
  /** 0.81.0: why the details were corrected (required when the National ID changes; kept in the history row). */
  readonly reason?: unknown;
}

export interface ListStudentsInput {
  readonly sort?: StudentSortKey;
  readonly direction?: 'asc' | 'desc';
  readonly status?: readonly StudentStatus[];
  /** 0.86.0: the name search (every word must appear; Arabic letters ا/أ/إ/آ, ه/ة, ي/ى treated as equal). */
  readonly search?: string;
  readonly page: PageRequest;
}

export interface StudentServiceDeps {
  readonly students: StudentRepository;
  readonly schools: Pick<SchoolLookup, 'findById' | 'listManagedSchoolIds'>;
  readonly parents: ParentLookup & ParentSchoolLinkLocker & ParentForStudentResolver;
  readonly unitOfWork: UnitOfWork;
  readonly outbox: OutboxService;
  readonly clock?: Clock;
}

/**
 * Public application contract of Module 19 (Students), Master Specification §36-§39 and the approved Module 19 decisions.
 *
 * It does NOT authorize its callers: routes use the Authorization Engine (`students.*` permissions, see student-authorization.ts) before they
 * call it. What it enforces itself are the business rules:
 *  - a Student is a business entity only (no login, no password, no session) with EXACTLY ONE Parent, one school, a name, a gender (MALE / FEMALE), a National ID, a
 *    join date and a lifecycle status; the group belongs to Module 20 and the address is derived from the Parent at read time;
 *  - registration needs an ACTIVE school and a Parent of the SAME organization that is actively linked to that school (the link row is locked,
 *    so a concurrent unlink cannot slip past); the name has at least three parts and its second and third parts are the Parent's first and
 *    second names; the National ID is 14 digits and unique GLOBALLY (pre-checked and guarded by a unique index; a duplicate is the neutral
 *    STUDENT_NATIONAL_ID_CONFLICT and nothing about the other student is revealed). An existing student is never moved or replaced;
 *  - lifecycle ACTIVE / INACTIVE / ARCHIVED with the documented transitions (see student-status.ts); students are never deleted;
 *  - the Parent, the school and the National ID can never be changed; a corrected name must still match the Parent's name;
 *  - every change keeps a history row (who, when, what, previous value, reason) and publishes an outbox event in the same transaction.
 */
export class StudentService {
  private readonly students: StudentRepository;
  private readonly schools: StudentServiceDeps['schools'];
  private readonly parents: StudentServiceDeps['parents'];
  private readonly unitOfWork: UnitOfWork;
  private readonly outbox: OutboxService;
  private readonly clock: Clock;

  constructor(deps: StudentServiceDeps) {
    this.students = deps.students;
    this.schools = deps.schools;
    this.parents = deps.parents;
    this.unitOfWork = deps.unitOfWork;
    this.outbox = deps.outbox;
    this.clock = deps.clock ?? new SystemClock();
  }

  // ---------------------------------------------------------------------------------------------- registration

  async registerStudent(input: RegisterStudentInput, actorId: string, tx?: TransactionContext): Promise<StudentDto> {
    // Input that needs no database is validated first (fail fast, no transaction opened for a malformed request).
    const fullName = normalizeStudentName(input.fullName);
    const nationalId = normalizeNationalId(input.nationalId);
    const gender = normalizeStudentGender(input.gender);
    const joinDate = input.joinDate === undefined || input.joinDate === null ? businessDateOf(this.clock.now()) : this.requireJoinDate(input.joinDate);

    return this.inTransaction(tx, async (t) => {
      const school = await this.schools.findById(input.schoolId, t);
      if (!school || school.status !== 'ACTIVE') throw studentError('STUDENT_SCHOOL_NOT_ACTIVE');

      // The Parent must exist, belong to the school's organization and be actively linked to THIS school. One neutral error for all three.
      const parent = await this.parents.findById(input.parentId, t);
      if (!parent || parent.organizationId !== school.organizationId) throw studentError('STUDENT_PARENT_NOT_LINKED_TO_SCHOOL');
      // Locks the Parent and the link (same order as the unlink): a concurrent unlink commits first (-> false) or sees this student afterwards.
      if (!(await this.parents.lockActiveSchoolLink(parent.id, school.id, t))) throw studentError('STUDENT_PARENT_NOT_LINKED_TO_SCHOOL');
      if (!studentNameMatchesParent(fullName, parent.name)) throw studentError('STUDENT_NAME_PARENT_MISMATCH');

      // Global uniqueness: the application checks first (clear error, no wasted write); the unique index decides concurrent attempts.
      if (await this.students.findByNationalId(nationalId, t)) throw studentError('STUDENT_NATIONAL_ID_CONFLICT');

      const student = Student.register({
        schoolId: school.id,
        organizationId: school.organizationId,
        parentId: parent.id,
        fullName,
        nationalId,
        gender,
        joinDate,
        createdBy: actorId,
        clock: this.clock,
      });
      await this.students.insert(student, t);
      await this.persistChanges(student, t);
      return this.toDto(student, t);
    });
  }

  /**
   * 0.88.0 (owner decision of 2026-12-14): ONE request registers the Student and finds or creates the Parent, all or nothing.
   *   1. The name is EXACTLY four parts; the Parent's three-part name is parts 2-4 (Module 08 `personNameParts`: a compound name is one part).
   *   2. The Parent is found by the PHONE (Module 17 `ensureParentForStudent`): an account with that phone must carry the same three-part name
   *      (`PARENT_IDENTITY_CONFLICT` otherwise), be active and belong to this organization; it is linked to the school when it is not yet.
   *      No account with that phone: the account (initial password, first-login change), the Parent and the school link are created.
   *   3. The Parent must not already have a child with the same first name (any school, any status): `STUDENT_DUPLICATE_CHILD_NAME`.
   *   4. The National ID stays globally unique; then the Student is created under that Parent.
   */
  async registerStudentWithParent(input: RegisterStudentWithParentInput, actorId: string, tx?: TransactionContext): Promise<StudentRegistrationResult> {
    // Input that needs no database is validated first (fail fast, no transaction opened for a malformed request).
    const name = parseStudentRegistrationName(input.fullName);
    const nationalId = normalizeNationalId(input.nationalId);
    const gender = normalizeStudentGender(input.gender);
    const joinDate = input.joinDate === undefined || input.joinDate === null ? businessDateOf(this.clock.now()) : this.requireJoinDate(input.joinDate);

    return this.inTransaction(tx, async (t) => {
      const school = await this.schools.findById(input.schoolId, t);
      if (!school || school.status !== 'ACTIVE') throw studentError('STUDENT_SCHOOL_NOT_ACTIVE');
      // Checked before anything is written (clear error); the unique index still decides concurrent attempts.
      if (await this.students.findByNationalId(nationalId, t)) throw studentError('STUDENT_NATIONAL_ID_CONFLICT');

      const resolved = await this.parents.ensureParentForStudent(
        { schoolId: school.id, name: name.parentName, phone: input.parentPhone, ...(input.villageName !== undefined ? { villageName: input.villageName } : {}) },
        actorId,
        t,
      );
      const parentId = resolved.parent.id;
      // Locks the Parent and the link: two registrations for the same Parent are serialized, so the same-name check below cannot be raced.
      if (!(await this.parents.lockActiveSchoolLink(parentId, school.id, t))) throw studentError('STUDENT_PARENT_NOT_LINKED_TO_SCHOOL');
      if (await this.parentHasChildNamed(parentId, name.firstName, t)) throw studentError('STUDENT_DUPLICATE_CHILD_NAME');

      const student = Student.register({
        schoolId: school.id,
        organizationId: school.organizationId,
        parentId,
        fullName: name.fullName,
        nationalId,
        gender,
        joinDate,
        createdBy: actorId,
        clock: this.clock,
      });
      await this.students.insert(student, t);
      await this.persistChanges(student, t);
      return { student: await this.toDto(student, t), parentId, parentAccountCreated: resolved.accountCreated, parentLinkedToSchool: resolved.linkCreated };
    });
  }

  /** Every child of the Parent (every school, every status), page by page. */
  private async parentHasChildNamed(parentId: string, firstName: string, t: TransactionContext): Promise<boolean> {
    let seen = 0;
    for (let page = 1; ; page += 1) {
      const { items, total } = await this.students.listByParent(parentId, { sort: 'createdAt', direction: 'asc', page: { page, pageSize: 100 } }, t);
      if (items.some((s) => sameStudentFirstName(s.snapshot.fullName, firstName))) return true;
      seen += items.length;
      if (items.length === 0 || seen >= total) return false;
    }
  }

  // ---------------------------------------------------------------------------------------------- reads

  async getStudent(studentId: string, tx?: TransactionContext): Promise<StudentDto> {
    const student = await this.students.findById(studentId, tx);
    if (!student) throw studentError('STUDENT_NOT_FOUND');
    return this.toDto(student, tx);
  }

  /** The Students of `schoolId` in any status (the route has already proven the caller manages that school). */
  async listStudentsOfSchool(schoolId: string, input: ListStudentsInput, tx?: TransactionContext): Promise<PageResult<StudentDto>> {
    const { items, total } = await this.students.listBySchool(schoolId, this.query(input), tx);
    return buildPageResult(await this.toDtos(items, tx), total, input.page);
  }

  /**
   * Read-only, for choosing a student (Module 38 report selectors): the Students of `schoolId` in ANY status (ACTIVE, INACTIVE and ARCHIVED, unless `status` narrows it), with the optional
   * organization guard, name search and id list applied IN THE QUERY before counting and paging. Only identification fields leave (no National ID, Parent or address). The caller has already
   * proven the school is inside its scope.
   */
  async listStudentsOfSchoolForSelection(schoolId: string, input: ListStudentsForSelectionInput, tx?: TransactionContext): Promise<PageResult<StudentSelectionDto>> {
    const { items, total } = await this.students.listBySchool(
      schoolId,
      {
        ...this.query(input),
        ...(input.organizationId !== undefined ? { organizationId: input.organizationId } : {}),
        ...(input.search !== undefined && input.search !== '' ? { search: input.search } : {}),
        ...(input.ids !== undefined ? { ids: input.ids } : {}),
      },
      tx,
    );
    return buildPageResult(
      items.map((student) => {
        const s = student.snapshot;
        return { id: s.id, schoolId: s.schoolId, organizationId: s.organizationId, fullName: s.fullName, status: s.status, joinDate: s.joinDate };
      }),
      total,
      input.page,
    );
  }

  /** Read-only, ONE `COUNT(*)`: the ACTIVE students of the organization inside the given schools (organization statistics). An empty list of schools counts nothing. */
  async countActiveStudentsOfSchools(organizationId: string, schoolIds: readonly string[], tx?: TransactionContext): Promise<number> {
    return this.students.countActiveByOrganizationSchools(organizationId, [...new Set(schoolIds)], tx);
  }

  /**
   * Read-only, for the School Manager dashboard (Module 16, 0.76.0): those of `studentIds` that belong to `schoolId` and are ACTIVE now (INACTIVE and ARCHIVED students are left
   * out; an unknown id is left out). The caller has already authorized the school. Writes nothing.
   */
  listActiveStudentIdsInSchool(schoolId: string, studentIds: readonly string[], tx?: TransactionContext): Promise<string[]> {
    return this.students.listActiveIdsInSchool(schoolId, studentIds, tx);
  }

  /** The caller's own children (the PARENT role: the Parent record is derived from the verified user id, no id is accepted). */
  async listChildrenOfParentUser(userId: string, input: ListStudentsInput, tx?: TransactionContext): Promise<PageResult<StudentDto>> {
    const parent = await this.parents.findByUserId(userId, tx);
    if (!parent) return buildPageResult([], 0, input.page);
    const { items, total } = await this.students.listByParent(parent.id, this.query(input), tx);
    return buildPageResult(await this.toDtos(items, tx), total, input.page);
  }

  /**
   * A School Manager lists the Students of one Parent, ONLY in the schools the manager actively manages (a Parent linked to several schools never
   * exposes the children of a school the caller does not manage). The route has already proven that the Parent is linked to one of those schools.
   */
  async listChildrenOfParentForManager(parentId: string, managerUserId: string, input: ListStudentsInput, tx?: TransactionContext): Promise<PageResult<StudentDto>> {
    const schoolIds = await this.schools.listManagedSchoolIds(managerUserId);
    if (schoolIds.length === 0) return buildPageResult([], 0, input.page);
    const { items, total } = await this.students.listByParentInSchools(parentId, schoolIds, this.query(input), tx);
    return buildPageResult(await this.toDtos(items, tx), total, input.page);
  }

  /** The Student's change history, oldest first (who, when, what changed, the previous value, the reason). */
  async listHistory(studentId: string, tx?: TransactionContext): Promise<StudentHistoryDto[]> {
    if (!(await this.students.findById(studentId, tx))) throw studentError('STUDENT_NOT_FOUND');
    return (await this.students.listHistory(studentId, tx)).map(toStudentHistoryDto);
  }

  // ---------------------------------------------------------------------------------------------- update

  /**
   * Corrects the name, the gender and/or the join date (the gender also SETS it for a student registered before 0.80.0 that has none). An unchanged value changes nothing and records nothing; an ARCHIVED student is read-only.
   * A new name must still have at least three parts and still carry the Parent's first and second names as its second and third parts.
   */
  async updateStudent(studentId: string, input: UpdateStudentInput, actorId: string, tx?: TransactionContext): Promise<StudentDto> {
    if (input.fullName === undefined && input.gender === undefined && input.joinDate === undefined && input.nationalId === undefined) throw studentError('STUDENT_UPDATE_EMPTY');
    const fullName = input.fullName === undefined ? undefined : normalizeStudentName(input.fullName);
    const gender = input.gender === undefined ? undefined : normalizeStudentGender(input.gender);
    const joinDate = input.joinDate === undefined ? undefined : this.requireJoinDate(input.joinDate);
    const nationalId = input.nationalId === undefined ? undefined : normalizeNationalId(input.nationalId);
    const reason = normalizeReason(input.reason);

    return this.inTransaction(tx, async (t) => {
      const student = await this.students.lockById(studentId, t);
      if (!student) throw studentError('STUDENT_NOT_FOUND');
      if (student.status === 'ARCHIVED') throw studentError('STUDENT_ARCHIVED');
      if (fullName !== undefined) {
        const parent = await this.parents.findById(student.snapshot.parentId, t);
        if (!parent) throw new Error(`Student ${student.id} has a missing Parent ${student.snapshot.parentId}`); // data-integrity failure, not a client error
        if (!studentNameMatchesParent(fullName, parent.name)) throw studentError('STUDENT_NAME_PARENT_MISMATCH');
      }
      if (nationalId !== undefined && nationalId !== student.snapshot.nationalId) {
        // 0.81.0: still unique across the whole system (the unique index is the final guard against a race); the other student is never revealed.
        const holder = await this.students.findByNationalId(nationalId, t);
        if (holder && holder.id !== student.id) throw studentError('STUDENT_NATIONAL_ID_CONFLICT');
      }
      const changed = student.updateDetails({ fullName, gender, joinDate, nationalId, reason, actorId, clock: this.clock });
      if (changed.length > 0) {
        await this.students.update(student, t);
        await this.persistChanges(student, t);
      }
      return this.toDto(student, t);
    });
  }

  /**
   * 0.92.0 (owner decision of 2026-12-16): the Parent's name was corrected (Module 17 `updateParent`, inside ITS transaction): every child of that Parent whose name carries the
   * PREVIOUS Parent name (the same rule as a registration / name edit: `studentNameMatchesParent`) gets the new Parent name in their own name (`studentNameWithParent`: their first
   * name is kept). Each change is an ordinary name edit of the Student: history row (reason «تصحيح اسم ولي الأمر», the manager as actor) and the StudentUpdated event.
   * ARCHIVED students are left as they are (an archived student is never edited, `updateStudent`); a child whose name does not carry the previous Parent name is left unchanged
   * (it is never guessed). Returns the renamed children. Authorization: the caller (Module 17) already decided the manager may correct the Parent's account.
   */
  async renameChildrenAfterParentNameChange(
    parentId: string, previousParentName: string, newParentName: string, actorId: string, tx: TransactionContext,
  ): Promise<Array<{ readonly studentId: string; readonly previousFullName: string; readonly newFullName: string }>> {
    const renamed: Array<{ studentId: string; previousFullName: string; newFullName: string }> = [];
    const ids: string[] = [];
    for (let page = 1; ; page += 1) {
      const pageRequest = { page, pageSize: 100 };
      const { items, total } = await this.students.listByParent(parentId, { sort: 'createdAt', direction: 'asc', status: ['ACTIVE', 'INACTIVE'], page: pageRequest }, tx);
      ids.push(...items.map((s) => s.id));
      if (items.length === 0 || page * pageRequest.pageSize >= total) break;
    }
    for (const id of ids) {
      const student = await this.students.lockById(id, tx);
      if (!student || student.status === 'ARCHIVED' || student.snapshot.parentId !== parentId) continue;
      const previousFullName = student.snapshot.fullName;
      if (!studentNameMatchesParent(previousFullName, previousParentName)) continue;
      const newFullName = studentNameWithParent(previousFullName, newParentName);
      if (newFullName === previousFullName) continue;
      const changed = student.updateDetails({ fullName: newFullName, gender: undefined, joinDate: undefined, nationalId: undefined, reason: 'تصحيح اسم ولي الأمر', actorId, clock: this.clock });
      if (changed.length === 0) continue;
      await this.students.update(student, tx);
      await this.persistChanges(student, tx);
      renamed.push({ studentId: student.id, previousFullName, newFullName });
    }
    return renamed;
  }

  // ---------------------------------------------------------------------------------------------- lifecycle

  deactivateStudent(studentId: string, reason: unknown, actorId: string, tx?: TransactionContext): Promise<StudentDto> {
    return this.changeLifecycle('DEACTIVATE', studentId, reason, actorId, tx);
  }
  reactivateStudent(studentId: string, reason: unknown, actorId: string, tx?: TransactionContext): Promise<StudentDto> {
    return this.changeLifecycle('REACTIVATE', studentId, reason, actorId, tx);
  }
  archiveStudent(studentId: string, reason: unknown, actorId: string, tx?: TransactionContext): Promise<StudentDto> {
    return this.changeLifecycle('ARCHIVE', studentId, reason, actorId, tx);
  }

  // `async` so that an invalid reason is a rejected promise like every other failure (never a synchronous throw).
  private async changeLifecycle(action: StudentLifecycleAction, studentId: string, reasonInput: unknown, actorId: string, tx?: TransactionContext): Promise<StudentDto> {
    const reason = normalizeReason(reasonInput);
    return this.inTransaction(tx, async (t) => {
      const student = await this.students.lockById(studentId, t);
      if (!student) throw studentError('STUDENT_NOT_FOUND');
      if (!LIFECYCLE[action].from.includes(student.status)) throw studentError(student.status === 'ARCHIVED' ? 'STUDENT_ARCHIVED' : 'STUDENT_INVALID_STATUS_TRANSITION');
      if (action === 'REACTIVATE') {
        // Only back into a working school and a still-valid Parent relationship (the unlink guard keeps it valid; checked anyway, it is cheap).
        const school = await this.schools.findById(student.snapshot.schoolId, t);
        if (!school || school.status !== 'ACTIVE') throw studentError('STUDENT_SCHOOL_NOT_ACTIVE');
        if (!(await this.parents.lockActiveSchoolLink(student.snapshot.parentId, student.snapshot.schoolId, t))) throw studentError('STUDENT_PARENT_NOT_LINKED_TO_SCHOOL');
      }
      student.applyLifecycle(action, actorId, reason, this.clock);
      await this.students.update(student, t);
      await this.persistChanges(student, t);
      return this.toDto(student, t);
    });
  }

  // ---------------------------------------------------------------------------------------------- contracts for other modules

  /** Server-side facts the Authorization Engine resolver and Module 20 need (never taken from the client). */
  async findScopeById(studentId: string, tx?: TransactionContext): Promise<StudentScopeDto | undefined> {
    const student = await this.students.findById(studentId, tx);
    if (!student) return undefined;
    const s = student.snapshot;
    return { id: s.id, schoolId: s.schoolId, organizationId: s.organizationId, parentId: s.parentId, status: s.status };
  }

  /**
   * Read-only facts Module 38 (Reports) needs about many students at once: the name and the JOIN DATE (a business date; student data before it is never reported, §67).
   * A student that does not exist simply has no entry. Nothing here is a permission: the caller has already proven the ids lie inside the requester's scope.
   */
  async listReportFacts(studentIds: readonly string[], tx?: TransactionContext): Promise<StudentReportFactsDto[]> {
    const facts: StudentReportFactsDto[] = [];
    for (const id of new Set(studentIds)) {
      const student = await this.students.findById(id, tx);
      if (student) facts.push({ id, fullName: student.snapshot.fullName, joinDate: student.snapshot.joinDate });
    }
    return facts;
  }

  /**
   * Read-only, for the Parent report (Module 38): ALL the Parent's children (ANY lifecycle status: ARCHIVED and INACTIVE included, and the status is NOT returned), optionally only those in the given
   * schools (`schoolIds` empty: none). The caller (the report) has already proven the Parent and the schools lie inside the requester's scope; nothing here is a permission, a route or a change.
   * Ordered by name, then id.
   */
  async listChildrenOfParentForReport(query: { readonly parentId: string; readonly schoolIds?: readonly string[] }, tx?: TransactionContext): Promise<StudentChildReportDto[]> {
    if (query.schoolIds !== undefined && query.schoolIds.length === 0) return [];
    const children: StudentChildReportDto[] = [];
    for (let page = 1; ; page += 1) {
      const listing = { sort: 'fullName', direction: 'asc', page: { page, pageSize: 100 } } as const;
      const { items, total } =
        query.schoolIds === undefined ? await this.students.listByParent(query.parentId, listing, tx) : await this.students.listByParentInSchools(query.parentId, query.schoolIds, listing, tx);
      children.push(...items.map((s) => ({ id: s.snapshot.id, schoolId: s.snapshot.schoolId, fullName: s.snapshot.fullName, joinDate: s.snapshot.joinDate })));
      if (items.length === 0 || children.length >= total) break;
    }
    return children.sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));
  }

  /**
   * Read-only, for the Parent LIST report (Module 38, 0.74.0): the children of a PAGE of Parents, only inside the given schools (the requester's scope), in one query per 100 rows
   * (never one per Parent). Any lifecycle status; the status itself is not exposed (same rule as the PARENT report).
   */
  async listChildrenOfParentsForReport(
    query: { readonly parentIds: readonly string[]; readonly schoolIds: readonly string[] },
    tx?: TransactionContext,
  ): Promise<Array<StudentChildReportDto & { readonly parentId: string }>> {
    if (query.parentIds.length === 0 || query.schoolIds.length === 0) return [];
    const children: Array<StudentChildReportDto & { readonly parentId: string }> = [];
    for (let page = 1; ; page += 1) {
      const { items, total } = await this.students.listByParentsInSchools(query.parentIds, query.schoolIds, { sort: 'fullName', direction: 'asc', page: { page, pageSize: 100 } }, tx);
      children.push(...items.map((s) => ({ id: s.snapshot.id, parentId: s.snapshot.parentId as string, schoolId: s.snapshot.schoolId, fullName: s.snapshot.fullName, joinDate: s.snapshot.joinDate })));
      if (items.length === 0 || children.length >= total) break;
    }
    return children;
  }

  async findById(studentId: string, tx?: TransactionContext): Promise<StudentDto | undefined> {
    const student = await this.students.findById(studentId, tx);
    return student ? this.toDto(student, tx) : undefined;
  }

  /**
   * Read-only lookup by the globally unique National ID (Module 36 uses it to recognize an existing Student; nothing is created, moved or changed).
   * The input is normalized like a registration (Arabic-Indic digits accepted); an invalid National ID throws INVALID_STUDENT_NATIONAL_ID.
   */
  async findByNationalId(nationalId: unknown, tx?: TransactionContext): Promise<StudentDto | undefined> {
    const student = await this.students.findByNationalId(normalizeNationalId(nationalId), tx);
    return student ? this.toDto(student, tx) : undefined;
  }

  /**
   * Module 17's unlink guard (`ParentStudentDependencies`): how many students of `parentId` exist in `schoolId`, in EVERY status. An ARCHIVED
   * student still anchors the Parent-to-School relationship (the Parent of a student never changes in V1), so it blocks the unlink too.
   */
  countStudentsOfParentInSchool(parentId: string, schoolId: string, tx: TransactionContext): Promise<number> {
    return this.students.countByParentInSchool(parentId, schoolId, tx);
  }

  /**
   * Read-only (0.78.0, `childrenCount` of `GET /parents/schools/{schoolId}`): per Parent, how many students they have in `schoolId`, in EVERY status (the definition of the
   * Parents list report's `childrenCount`); children in other schools are never counted. ONE grouped query; a Parent without students maps to 0. The caller has authorized the school.
   */
  async countStudentsOfParentsInSchool(parentIds: readonly string[], schoolId: string, tx?: TransactionContext): Promise<Map<string, number>> {
    const rows = await this.students.countByParentsInSchool(parentIds, schoolId, tx);
    const counts = new Map(rows.map((r) => [r.parentId, r.total]));
    return new Map(parentIds.map((id) => [id, counts.get(id) ?? 0]));
  }

  // ---------------------------------------------------------------------------------------------- internals

  private requireJoinDate(value: unknown): string {
    if (!isIsoDate(value)) throw studentError('INVALID_STUDENT_JOIN_DATE');
    return value;
  }

  private query(input: ListStudentsInput) {
    return {
      sort: input.sort ?? 'createdAt', direction: input.direction ?? 'desc', ...(input.status && input.status.length > 0 ? { status: input.status } : {}),
      ...(input.search !== undefined && input.search.trim() !== '' ? { search: input.search } : {}), page: input.page,
    } as const;
  }

  /** Stores the history rows and publishes the events recorded by the aggregate, in the caller's transaction. */
  private async persistChanges(student: Student, t: TransactionContext): Promise<void> {
    await this.students.insertHistory(student.pullHistory(), t);
    await this.outbox.publishFrom(student, t);
  }

  private async toDto(student: Student, tx?: TransactionContext): Promise<StudentDto> {
    const address = await this.parents.getCurrentAddress(student.snapshot.parentId, tx);
    return toStudentDto(student, address);
  }

  private async toDtos(students: readonly Student[], tx?: TransactionContext): Promise<StudentDto[]> {
    const parentIds = [...new Set(students.map((s) => s.snapshot.parentId))];
    const addresses = new Map<string, Awaited<ReturnType<ParentLookup['getCurrentAddress']>>>();
    await Promise.all(parentIds.map(async (id) => addresses.set(id, await this.parents.getCurrentAddress(id, tx))));
    return students.map((s) => toStudentDto(s, addresses.get(s.snapshot.parentId)));
  }

  private inTransaction<T>(tx: TransactionContext | undefined, work: (tx: TransactionContext) => Promise<T>): Promise<T> {
    return tx ? work(tx) : this.unitOfWork.run(work);
  }
}

/** What downstream modules (Groups 20, Attendance 26, Subscriptions 33...) should depend on (read-only). */
export type StudentLookup = Pick<StudentService, 'findById' | 'findScopeById' | 'listReportFacts'>;

/** Read-only lookup for the Parent report (Module 38). */
export type StudentChildrenReportLookup = Pick<StudentService, 'listChildrenOfParentForReport' | 'listChildrenOfParentsForReport'>;

/** A child of a Parent as the Parent report needs it: no lifecycle status. */
export interface StudentChildReportDto {
  readonly id: string;
  readonly schoolId: string;
  readonly fullName: string;
  /** `YYYY-MM-DD` (Africa/Cairo). */
  readonly joinDate: string;
}

/** Input of `listStudentsOfSchoolForSelection`: the usual list input plus the query-level narrowing. */
export interface ListStudentsForSelectionInput extends ListStudentsInput {
  /** Only students of this organization (query-level guard). */
  readonly organizationId?: string;
  /** Substring of the full name. */
  readonly search?: string;
  /** Only these student ids (an empty list matches nothing). */
  readonly ids?: readonly string[];
}

/** What a selection list needs to identify a student: no National ID, Parent or address. */
export interface StudentSelectionDto {
  readonly id: string;
  readonly schoolId: string;
  readonly organizationId: string;
  readonly fullName: string;
  readonly status: StudentStatus;
  /** `YYYY-MM-DD` (Africa/Cairo). */
  readonly joinDate: string;
}

export interface StudentReportFactsDto {
  readonly id: string;
  readonly fullName: string;
  /** `YYYY-MM-DD` (Africa/Cairo). */
  readonly joinDate: string;
}

/** Read-only National ID lookup for Module 36 (Excel Import). */
export type StudentNationalIdLookup = Pick<StudentService, 'findByNationalId'>;

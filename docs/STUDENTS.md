# Module 19 — Students

Implementation notes of `src/modules/19-students` (version 0.25.0). Business requirements: `docs/MASTER-SPECIFICATION.md` §36-§39 (Student entity, name, National ID, lifecycle). The three Module 19 decisions below were **approved by the project owner** in the Module 19 authorization message (2026-10-20); they are not yet written into the Master Specification (see "Pending" at the end).

## What a Student is
A **business entity only**: no login, no password, no token, no session, no user account. It has exactly one Parent (Module 17), one school (Module 16), a name, a **gender** (`MALE` / `FEMALE`, required for every new student since 0.80.0; `null` only for a student registered before that), a National ID, a join date and a lifecycle status. It does **not** store a group (Module 20 owns group assignment and its history) and it does **not** store an address: the address read back is the Parent's **current** address, derived at read time (§28/§37) and it follows the Parent's address.

## Approved decisions
1. **Permissions** (all scopes resolved server-side, never from the request):
   - `SCHOOL_MANAGER`: create, list, read, update, deactivate, reactivate, archive and read the history of Students **of their own school only**.
   - `PARENT`: read **only their own linked children** (`GET /students/:id`, `GET /students/mine`); no write, no lifecycle.
   - `TEACHER`: read **only** a Student of a group assigned to them (and only inside a school they are actively linked to); no write, no lifecycle. The Teacher receives a minimal view (see below).
   - `ORGANIZATION_MANAGER` and `MAIN_ADMIN`: no Student permission (a scope never grants a permission).
2. **Lifecycle**: `ACTIVE`, `INACTIVE`, `ARCHIVED`. Only the School Manager changes it. Students with history are never hard-deleted (there is no delete operation at all). Parent and Teacher cannot change the status.
3. **National ID**: the Egyptian 14-digit National ID is unique **globally** across the system (every organization, school and status).

## Rules enforced by the service
- **Registration** needs an `ACTIVE` school and a Parent that belongs to the **same organization** and is **actively linked to that school** (one neutral error `STUDENT_PARENT_NOT_LINKED_TO_SCHOOL` for unknown / foreign / unlinked, so nothing is revealed across organizations). The link row is **locked** in the registration transaction (`ParentService.lockActiveSchoolLink`, same lock order as the unlink), so a student can never attach to a link that is being removed.
- **Name** (§37): at least three parts; the **second** part is the Parent's **first** name and the **third** part the Parent's **second** name (same comparison as identity matching: exact text, Latin case ignored, Arabic letters never folded). A fourth part and more are allowed.
- **National ID** (§38): exactly 14 digits (surrounding spaces trimmed, Arabic-Indic digits converted to ASCII; nothing else accepted). Only the format is validated: no century/birth-date/governorate-code rule is invented.
- **Join date**: optional `YYYY-MM-DD`; defaults to today's business date (Africa/Cairo) because the Excel columns (§75) carry no join date. No future-date restriction was invented.
- **Exactly one Parent, never moved**: the Parent, the school and the National ID can never be changed (no transfer in V1, no automatic move to another Parent, no ID-correction workflow). A duplicate National ID moves and replaces nothing.
- **Gender** (0.80.0): REQUIRED at registration (`gender`, case-insensitive, otherwise `INVALID_STUDENT_GENDER` 400). Returned as `gender` in the full student view (not in the Teacher's minimal view) and in the history (`previousGender` / `newGender`). Migration `20261207100000-students-gender.js` adds the nullable column `students.gender` (CHECK `MALE`/`FEMALE`) and `student_history.previous_gender` / `new_gender`; existing students keep `NULL`.
- **Update** (ACTIVE or INACTIVE only): the name, the gender and/or the join date (sending the gender also SETS it for a student that has none). A corrected name must still carry the Parent's first and second names as parts 2 and 3. An unchanged value changes nothing and records nothing. An `ARCHIVED` student is read-only.
- **Every change** appends a `student_history` row (who, when, what, previous value, reason) and publishes an outbox event in the same transaction.

## Lifecycle (documented transitions)
| Action | From | To | Extra conditions |
|---|---|---|---|
| `POST /students/:id/deactivate` | ACTIVE | INACTIVE | none |
| `POST /students/:id/reactivate` | INACTIVE | ACTIVE | school must be `ACTIVE`; the Parent link must still be active |
| `POST /students/:id/archive` | ACTIVE, INACTIVE | ARCHIVED | none |

`ARCHIVED` is **final in V1** (no action leaves it; `STUDENT_ARCHIVED`). Any other move is `STUDENT_INVALID_STATUS_TRANSITION`. An optional free-text `reason` (≤ 500 characters) is kept in the history. The School Manager role alone can perform every lifecycle action, including reactivation.

## National ID uniqueness: enforcement strategy
1. **Database (final guard):** `UNIQUE INDEX uq_students_national_id (national_id)` on the whole table: no school or organization column in it, and **every status** counts, so archiving never frees an ID. `CHECK` constraints reinforce the format (14 ASCII digits).
2. **Application (clear error, no wasted write):** the registration transaction looks the ID up first and answers `409 STUDENT_NATIONAL_ID_CONFLICT`.
3. **Concurrency:** two simultaneous registrations of the same ID: one wins at the unique index; the repository maps the database duplicate error to the same `STUDENT_NATIONAL_ID_CONFLICT` and the losing transaction rolls back completely (student, history and event).
4. **Safe duplicate handling:** the error and message never say which school, organization or student holds the ID; no existing record is moved, replaced or modified. (A School Manager can still learn that the ID is registered somewhere: unavoidable for a global uniqueness rule.)

## Teacher view
A Teacher reading a Student receives only `id, schoolId, fullName, joinDate, status`: no National ID, no Parent reference and no (Parent-derived) address. This is data minimization chosen by the implementation; the approved decision only says a Teacher may read their students. Reversible on request.
The Teacher relationship comes from Module 20 (Groups): since 0.26.0 `src/config/students.ts` wires `GroupService.isStudentInGroupOfTeacher`, so a Teacher reads a student only while the student is in an **ACTIVE group of that Teacher** (and only inside a school they are actively linked to). The temporary fail-closed stand-in `GROUPS_MODULE_NOT_IMPLEMENTED_YET_FOR_STUDENTS` is no longer wired (still exported, unused; a boundary test asserts it). Module 20 also ends the group period of an `ARCHIVED` student through the `StudentStatusChanged` event. A Teacher **listing** of students is the group's student list (`GET /groups/{id}/students`).

## Endpoints (under `/api/v1/students`, documented in OpenAPI, tag `Students`)
| Method and path | Permission | Who |
|---|---|---|
| `POST /students` | `students.student.create` + `parents.parent.create` (0.88.0) | SCHOOL_MANAGER of `schoolId` |
| `GET /students/mine` | `students.student.list-own-children` (unscoped) | PARENT |
| `GET /students/schools/{schoolId}` | `students.student.list` | SCHOOL_MANAGER of the school (paginated; `filter[status]`, `sort`) |
| `GET /students/{id}` | `students.student.read` | SCHOOL_MANAGER of the school, PARENT of the student, TEACHER of a group the student is in |
| `GET /students/{id}/history` | `students.student.read-history` | SCHOOL_MANAGER of the school |
| `PATCH /students/{id}` | `students.student.update` | SCHOOL_MANAGER of the school |
| `POST /students/{id}/deactivate` / `reactivate` / `archive` | `students.student.deactivate` / `reactivate` / `archive` | SCHOOL_MANAGER of the school |

The MANAGEMENT/`STUDENT` scope resolver is **role-aware** and answers `true` only on positive proof for the role being checked (School Manager of the student's school; Parent whose record is the student's Parent; Teacher actively linked to the school **and** assigned the student through a group). A missing student is denied (`403`, existence never revealed).

## Errors
`INVALID_STUDENT_NAME`, `STUDENT_NAME_PARENT_MISMATCH`, `INVALID_STUDENT_NATIONAL_ID`, `INVALID_STUDENT_JOIN_DATE`, `INVALID_STUDENT_REASON`, `STUDENT_UPDATE_EMPTY`, `STUDENT_NOT_FOUND`, `STUDENT_SCHOOL_NOT_ACTIVE`, `STUDENT_PARENT_NOT_LINKED_TO_SCHOOL`, `STUDENT_NATIONAL_ID_CONFLICT` (409), `STUDENT_INVALID_STATUS_TRANSITION`, `STUDENT_ARCHIVED`, `STUDENT_CONCURRENT_MODIFICATION` (409). Arabic and English messages are registered through Module 03.

## Events (outbox, same transaction; identifiers and statuses only, never a name or National ID)
`StudentRegistered`, `StudentUpdated` (`changedFields`), `StudentStatusChanged` (`previousStatus` → `status`). Group and assignment events belong to Module 20.

## Database (migration `20261020100000-create-students`)
- `students`: `id`, `school_id`, `organization_id`, `parent_id` (plain references, **no foreign key to other modules' tables**), `full_name`, `national_id CHAR(14)`, `join_date DATE`, `status`, `created_by`, `version` (optimistic lock), timestamps. Indexes: unique `national_id`; `(school_id, status)`, `(school_id, created_at)`, `(parent_id, school_id)`. CHECKs: status, 14-digit National ID, non-blank name.
- `student_history`: append-only (`seq` insertion order), `RESTRICT` key to `students` (a student with history can never be deleted at the database level either).
- The update statement never touches `parent_id`, `school_id`, `organization_id` or `national_id`.

## Impact on existing modules
- **Module 17:** one additive method `ParentService.lockActiveSchoolLink` and the exported type `ParentSchoolLinkLocker`; `src/config/parents.ts` now wires the real Students guard (`countStudentsOfParentInSchool`, **every status counted**: an archived student still anchors the link) instead of the temporary stub (still exported, now unused). No other Module 17 behavior changed.
- No existing migration was changed.
- Test helpers: `tests/helpers/parents-harness.ts` and `teachers-harness.ts` gained additive options (`useStudentGuard`, `extraStores`).

## Pending / for confirmation
1. Record the three approved decisions in `docs/MASTER-SPECIFICATION.md` (not done: only you decide when the specification is amended).
2. Defaults chosen by the implementation, easy to change: `ARCHIVED` final; only name and join date updatable; archived students still block the Parent unlink; minimal Teacher view; join date defaults to today.
3. (Done in 0.26.0) Module 20 replaced the Teacher stand-in; the Student's group is Module 20 data (`docs/GROUPS.md`).

## Read-only contract for the Parent report (0.58.0)
`StudentService.listChildrenOfParentForReport({ parentId, schoolIds? })` returns ALL of a Parent's children of ANY lifecycle status (ARCHIVED and INACTIVE included) as `{ id, schoolId, fullName, joinDate }`, ordered by name then id, optionally only those in the given schools (an empty list: none). The status is never returned. It reads through the existing `listByParent` / `listByParentInSchools` queries, writes nothing, adds no permission, no route, no event and no migration. Module 38 (PARENT report) is its only user and proves the Parent and the schools inside the requester's scope before calling it.

## Read contract for the report selectors (0.70.0)
`listStudentsOfSchoolForSelection(schoolId, input)`: the school's students in ANY status (unless `status` narrows it) with the optional `organizationId` guard, `search` (full-name substring) and `ids` list applied in the query before counting and paging; returns identification fields only (`id`, `schoolId`, `organizationId`, `fullName`, `status`, `joinDate`; no National ID, Parent or address). `StudentRepository.listBySchool` gained the same optional narrowing; existing callers are unchanged. Used by Module 38's report selectors (docs/REPORT-MODULES.md).

- 0.71.0: `countActiveStudentsOfSchools(organizationId, schoolIds)` (+ `StudentRepository.countActiveByOrganizationSchools`, one `COUNT(*)`), for the organization statistics.

## School Manager dashboard read (additive, 0.76.0)
`StudentService.listActiveStudentIdsInSchool(schoolId, studentIds)` (+ `StudentRepository.listActiveIdsInSchool`, in-memory and SQL): those of the ids that belong to the school and are ACTIVE now (by primary key). No rule changed.

## `groupId` / `groupName` on the student read endpoints (0.78.0)
`GET /students/schools/{schoolId}`, `GET /students/{id}` (full view: School Manager, the Student's Parent), `GET /students/parents/{parentId}` and `GET /students/mine` return each student with `groupId` and `groupName`: the group the student is CURRENTLY in (open assignment period, inside the student's school); both null when the student is in no group. Schema `StudentWithGroup`. The Teacher's minimal view and every write response are unchanged.
- Groups belong to Module 20 (which depends on this module): new port `StudentGroupLookup` (`application/ports/student-group-lookup.ts`), wired in `src/config/student-group-lookup.ts` to `GroupService.listCurrentGroupsOfStudents`. ONE read per school present in the page (no N+1). A router built without the lookup returns null for both.
- `StudentService.countStudentsOfParentsInSchool` / `StudentRepository.countByParentsInSchool` (0.78.0): per Parent, the students in one school, every status, ONE grouped query (`ix_students_parent_school`); used by the Parents list.

## National ID correction (0.81.0, owner decision of 2026-12-09)
`PATCH /students/{id}` also accepts `nationalId` and `reason`. A changed National ID needs a non-empty reason (`STUDENT_NATIONAL_ID_REASON_REQUIRED`, 400), must still be 14 digits (`INVALID_STUDENT_NATIONAL_ID`) and unique in the whole system (`STUDENT_NATIONAL_ID_CONFLICT`, 409, the unique index is the final guard). The history row (`DETAILS_UPDATED`) keeps `previousNationalId`, `newNationalId` and the reason (migration `20261209110000-student-history-national-id`). `StudentUpdated.changedFields` may contain `NATIONAL_ID` (never the number). The Parent and the school still never change.

## Search (0.86.0, owner decision of 2026-12-14)
`?search=` on `GET /students/schools/{schoolId}`, `GET /students/mine` and `GET /students/parents/{parentId}`: by name. A name search matches when every word typed appears in the name (any order; part of a word is enough); for the search only, ا/أ/إ/آ, ه/ة and ي/ى are the same letter, and tatweel / short vowels typed are ignored. In SQL: one `full_name REGEXP` per word. The same rule now also applies to the existing name search of the student selection list (it was a plain substring before). At most 100 characters; an empty search lists everything. The search narrows the list in the same query that counts and pages (the total counts matches only) and never widens the scope. Shared rule: `00-shared-kernel/domain/services/text-search.ts`.

## Compound names (0.87.0, owner decision of 2026-12-14)
«عبد الله أحمد محمد» is a valid Student name and matches the Parent «أحمد محمد علي» (Student parts 2-3 = Parent parts 1-2). A compound name counts as ONE part: عبد / أبو / أبي / أبا with the next word, and a word with الدين / الله / الإسلام / الحق / الرب after it. The name is stored exactly as typed. Rule: Module 08 `personNameParts`.

## Registration with the Parent's phone (0.88.0, owner decision of 2026-12-14)
`POST /students` body: `schoolId`, `fullName` (EXACTLY four parts; a compound name such as عبد الله is one part), `nationalId`, `gender`, `parentPhone`, optional `joinDate` and `villageName`. `parentId` is no longer accepted. One transaction, all or nothing:
1. The Parent's three-part name = parts 2-4 of the Student's name (`STUDENT_NAME_NOT_FOUR_PARTS` otherwise).
2. The National ID must be free (`STUDENT_NATIONAL_ID_CONFLICT`).
3. The Parent is found by the phone, linked to the school, or created (Module 17, see `PARENTS.md`): `PARENT_IDENTITY_CONFLICT` when the phone's account has another name.
4. The Parent must not already have a child with the same first name, in any school and any status (`STUDENT_DUPLICATE_CHILD_NAME`, 409). The Parent row is locked first, so two requests cannot both pass.
5. The Student is created. The response is the Student plus `parentAccountCreated` and `parentLinkedToSchool`.
Unchanged: `PATCH /students/{id}` (name of at least three parts whose parts 2-3 are the Parent's first two names). 0.88.2: the Excel import follows the same four-part rule (see `EXCEL-IMPORT.md`).

## Name carried from a corrected Parent name (0.92.0)
`StudentService.renameChildrenAfterParentNameChange(parentId, previousParentName, newParentName, actorId, tx)` (public; called only by Module 17 inside `updateParent`): see `docs/PARENTS.md` "Children follow a corrected Parent name". Domain rule `studentNameWithParent` (exported).


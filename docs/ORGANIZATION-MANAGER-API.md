# Organization Manager API coverage (0.72.0)

Backend readiness for the Organization Manager frontend. Every path is under `/api/v1`, every response uses the standard envelope (`{ success, data, meta? }`, errors `{ success: false, error: { code, message } }`), lists use `page`, `pageSize` (default 20, max 100), `sort`, `filter[...]`, `search`, and paginated responses carry `meta = { page, pageSize, total, totalPages }`.

**Organization context.** The session's ACTIVE ENTITY (selected at login when the account has one organization, otherwise with `POST /auth/switch-entity`) is the only organization any Organization Manager call can read or change. Module 10 re-validates it on every request; the entity-bound Authorization Engine refuses an Organization Manager without one. An id of another organization's school, group, student, teacher, assignment or audit record is refused (403, or an empty page / 404 where documented), never filtered on the client.

Status legend: IMPLEMENTED = added in 0.72.0; REUSED = existing endpoint, verified; NOT SUPPORTED / BLOCKED = see the notes.

## Coverage matrix

| Frontend screen | Operation | API | Method | Endpoint | Status | Notes |
|---|---|---|---|---|---|---|
| Session | Log in / refresh / log out / log out everywhere | Existing | POST | `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all` | REUSED | Unchanged. |
| Session | Switch role / switch organization | Existing | POST | `/auth/switch-role`, `/auth/switch-entity` | REUSED | Unchanged; every later call uses the new active organization. |
| Session | Change password / password recovery | Existing | POST | `/auth/change-password`, `/auth/password-recovery/*` | REUSED | Unchanged. |
| Dashboard | School counts per status, pending requests | New | GET | `/organizations/{id}/dashboard` | IMPLEMENTED | `schools.{total,active,pending,inactive,rejected}`, `schoolRequests.pending`; database `COUNT(*)`; active organization only. |
| Dashboard | Active schools / groups / students | Existing | GET | `/organizations/{id}/statistics` | REUSED | ACTIVE schools; ACTIVE groups and students of those schools (0.71.0). |
| Organization profile | Read the organization | Existing | GET | `/organizations/{id}` | REUSED | `id, code, name, status, countryId, administrativeUnitId, villageName, createdAt, updatedAt`. READ-ONLY: no update endpoint exists (not added: no approved rule). |
| Organization profile | The organization the session acts in | Existing | GET | `/organizations` | REUSED | Only the active organization (0.70.0). |
| Schools | List, paginate, search (name/code), filter by status / country / administrative unit (+descendants), sort (createdAt, code, name, status) | Existing | GET | `/schools` | REUSED | Active organization only, in the SQL query before counting and paging; search has a real-database test (0.71.1). |
| Schools | School details (address unit, GPS + accuracy, status, decision, applicant) | Existing | GET | `/schools/{id}` | REUSED | `administrativeUnit` is resolved; another organization's school: 403. |
| Schools | Create a school | Existing | POST | `/schools` | REUSED | Always PENDING, no applicant, no manager; GPS accuracy ≤ 20 m; unit must belong to the organization's country. |
| Schools | Edit name / other fields | — | — | — | NOT SUPPORTED | No update operation and no approved business rule for editing. Needs an owner decision (which fields, in which statuses). |
| Schools | Set the administrative unit | Existing | PUT | `/schools/{id}/administrative-unit` | REUSED | |
| Schools | Correct GPS | Existing | PATCH | `/schools/{id}/gps` | REUSED | Only while PENDING (`SCHOOL_GPS_LOCKED` after approval); history kept. |
| Schools | Deactivate / reactivate | Existing | POST | `/schools/{id}/deactivate`, `/schools/{id}/reactivate` | REUSED | ACTIVE ⇄ INACTIVE only; other transitions `SCHOOL_INVALID_STATUS_TRANSITION`. |
| School requests | List / filter by status / search / paginate | Existing | GET | `/schools?filter[status]=PENDING` | REUSED | A request IS the PENDING school (no separate record). |
| School requests | Request details | Existing | GET | `/schools/{id}` | REUSED | `applicantUserId`, `applicantName` for public submissions. |
| School requests | Approve | Existing | POST | `/schools/{id}/approve` | REUSED | → ACTIVE; a public submission's applicant becomes its manager in the same transaction (`{ school, manager|null }`). |
| School requests | Reject (with reason) | Existing | POST | `/schools/{id}/reject` | REUSED | Reason 1–500 characters required; REJECTED is terminal and releases the name. |
| School requests | Public submission (regression) | Existing | POST | `/schools/submissions` | REUSED | Unchanged; rate limited; PENDING with applicant. |
| School manager | Current manager | New | GET | `/schools/{id}/manager` | IMPLEMENTED | ACTIVE assignment + account, or `manager: null`; an ended assignment is never "current". |
| School manager | Assignment history | New | GET | `/schools/{id}/manager/history` | IMPLEMENTED | Active and ended, oldest first. |
| School manager | Assign / replace | Existing | PUT | `/schools/{id}/manager` | REUSED | One active manager per school (409 while one is active): replacing = revoke, then assign. |
| School manager | End (revoke) | Existing | DELETE | `/schools/{id}/manager` | REUSED | History kept. |
| School managers | Candidates / managers linked to the organization | Existing | GET | `/organizations/{id}/users` | REUSED | `linkedAs` includes `SCHOOL_MANAGER`; not per school. |
| School managers | Schools without a manager (as a list filter) | — | — | — | NOT SUPPORTED | No list filter exists; the frontend can call `GET /schools/{id}/manager` per school. A backend filter would be a new `GET /schools` filter (backend change, no business decision needed). |
| Region managers | List current / history / assign / revoke | Existing | GET, POST, DELETE | `/organizations/{id}/region-managers`, `/history`, `/{assignmentId}` | REUSED | Overlapping active areas of the same user are refused under a lock; revoked rows are kept; unit must be in the organization's country and not a village level. |
| Region managers | Unit name and manager name in the assignment | — | — | — | NOT SUPPORTED (frontend join) | The assignment carries `administrativeUnitId` and `userId` only; names come from `GET /administrative-units/{unitId}` and `GET /organizations/{id}/users`. |
| Teachers | Every Teacher of the organization (with or without a school link), paginate, filter by school | New | GET | `/teachers/organizations/{organizationId}` | IMPLEMENTED | One row per Teacher; `schoolIds` = ACTIVE links; no search (names are on the accounts). |
| Teachers | Teachers of one school | Existing | GET | `/teachers/schools/{schoolId}` | REUSED | SCHOOL_MANAGER only (unchanged). |
| Reports | Payment, attendance, memorization, revision, evaluation, student, group, teacher, parent reports (JSON, CSV, XLSX) | Existing | GET | `/reports/{type}`, `/reports/{type}/csv`, `/reports/{type}/xlsx` | REUSED | Strict active organization (0.71.1); cross-organization ids 403 `REPORT_SCOPE_FORBIDDEN`. |
| Reports | School, performance and geographic reports; PDF export | — | — | — | NOT SUPPORTED | Not built (owner decisions pending: PDF library; report definitions). |
| Report selectors | Schools | Existing | GET | `/schools` | REUSED | |
| Report selectors | Groups / students of a school | Existing | GET | `/reports/schools/{schoolId}/groups`, `/students` | REUSED | Active organization only (0.70.0). |
| Report selectors | Teachers | New | GET | `/teachers/organizations/{organizationId}?filter[schoolId]=` | IMPLEMENTED | |
| Activity log | Audit records of the active organization, filters, pagination, sort, actor | Modified | GET | `/audit-logs`, `/audit-logs/{id}` | IMPLEMENTED | Now limited to the ACTIVE organization (was every administered organization); new `actorName`. |
| Reference data | Countries, administrative structure, root units, unit, children (search, type filter) | Existing | GET | `/countries`, `/countries/{countryId}/administrative-structure`, `/countries/{countryId}/administrative-units`, `/administrative-units/{unitId}`, `/administrative-units/{unitId}/children` | REUSED | Localized labels; unchanged. |

## New and modified endpoints

### `GET /organizations/{id}/dashboard` (new)
- Auth: Bearer token. Permission `organizations.organization.read` (ORGANIZATION_MANAGER, ORGANIZATION management scope) and a service check: the session must act as ORGANIZATION_MANAGER with `id` as its active entity.
- Response 200:
  ```json
  { "success": true, "data": { "organizationId": "…", "schools": { "total": 31, "active": 25, "pending": 3, "inactive": 2, "rejected": 1 }, "schoolRequests": { "pending": 3 } } }
  ```
- Errors: 400 `VALIDATION_FAILED` (id not a UUID), 401, 403 `ACCESS_DENIED` (not the active organization, no entity, another role).
- Sources: `schools.status` counted per status with `organization_id = :id`.

### `GET /schools/{id}/manager` and `GET /schools/{id}/manager/history` (new)
- Auth: Bearer token. Permission `schools.manager.read` (ORGANIZATION_MANAGER, REGION_MANAGER; SCHOOL management scope: the school's organization must be the active one, or inside the Region Manager's active assignment).
- `/manager` 200: `{ "schoolId": "…", "manager": null }` or `{ "schoolId": "…", "manager": { "id", "schoolId", "userId", "source", "assignedAt", "assignedBy", "revokedAt": null, "revokedBy": null, "isActive": true, "user": { "id", "fullName", "phone", "isActive" } } }`.
- `/manager/history` 200: an array of the same objects, oldest first (`isActive: false` with `revokedAt` for ended ones).
- Errors: 400, 401, 403 `ACCESS_DENIED` (another organization's or an unknown school), 404 `SCHOOL_NOT_FOUND`.

### `GET /teachers/organizations/{organizationId}` (new)
- Auth: Bearer token. Permission `organizations.organization.read` + service check (ORGANIZATION_MANAGER acting in exactly this organization).
- Query: `page`, `pageSize`, `sort=createdAt|-createdAt`, `filter[schoolId]` (UUID of a school of this organization).
- Response 200 (paginated): items `{ id, userId, organizationId, name, phone, schoolIds, createdAt, updatedAt }`.
- Errors: 400, 401, 403 `ACCESS_DENIED` (another organization, no entity, another role, or a `filter[schoolId]` of another organization).

### `GET /audit-logs`, `GET /audit-logs/{id}` (modified)
- ORGANIZATION_MANAGER: only records whose `organizationId` is the active organization; SCHOOL_MANAGER: only the active school's records. No entity or one not held: empty page / 404. `filter[organizationId]` of another organization: empty page. MAIN_ADMIN unchanged.
- New field `actorName` (string or null) on every record (additive).

## Database
No migration, table, column or index was added. The new reads use existing columns (`schools.organization_id`/`status`, `teachers.organization_id`, `teacher_schools`, `school_managers`).

## Remaining items
- School field editing (owner decision), "schools without a manager" filter (backend change), region assignment names (frontend join), school/performance/geographic reports and PDF (owner decisions), Teacher name search (names live in Module 08).
- Audit records without an organization or school (identity, roles) stay MAIN_ADMIN only: they cannot be attributed to an organization reliably.
- The 0.65.0 entity gap in Exams, Payments, Subscriptions, Excel import and the manager actions of Sessions, Memorization, Revision and Evaluations is outside the Organization Manager screens and unchanged.

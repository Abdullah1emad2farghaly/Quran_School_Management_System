# Role + Entity + Permissions, and the Region Manager (0.65.0)

Owner-approved model (see PROJECT-CHANGELOG 0.65.0). Three separate concepts decide every request:

| Concept | What it is | Where it lives |
|---|---|---|
| **Role** | What the person is responsible for (`MAIN_ADMIN`, `ORGANIZATION_MANAGER`, `REGION_MANAGER`, `SCHOOL_MANAGER`, `TEACHER`, `PARENT`, `STUDENT`, `SUBSCRIPTION_COLLECTOR`) | `user_roles` (Module 09); the **active role** is per session (`auth_sessions.active_role`, Module 10) |
| **Entity** | Where the person acts right now. **Mandatory part of authorization**, not UI metadata | `auth_sessions.active_entity_id` (Module 10), re-validated on every request |
| **Permission** | What the person may do inside that entity | Module policies registered with the Authorization Engine (Module 12) |

A decision is `authenticated user AND active role AND active entity AND permission AND resource ownership/scope AND organization boundary`. Knowing an id is never enough.

## Entities

| Active role | Entity (`entityKind`) | Valid entities (re-read on every request) |
|---|---|---|
| `ORGANIZATION_MANAGER` | `ORGANIZATION` | ACTIVE organizations the user administers (Module 13) |
| `SCHOOL_MANAGER` | `SCHOOL` | ACTIVE schools the user actively manages (Module 16) |
| `TEACHER` | `SCHOOL` | ACTIVE schools where the teacher has an ACTIVE teaching link (Module 18 `teacher_school_links`; removed/unlinked links are absent). NOT the school manager relation |
| `REGION_MANAGER` | `REGION_ASSIGNMENT` | The user's effective assignments: active, organization ACTIVE, role still held (Module 16) |
| others | none | no entity concept |

Selection rule (`effectiveActiveEntity`, pure, Module 10): the stored entity while it is still valid; otherwise the **only** valid entity (`autoSelected: true`); otherwise none: with several valid entities the client must choose (`selectionRequired: true`), with none nothing is invented (`availableEntities: []`). Never "the first one". Switching the role clears the entity.

Authentication answers (login, refresh, `switch-role`, `switch-entity`) carry `entityKind`, `activeEntity`, `availableEntities`, `autoSelected`, `selectionRequired`; `schoolId` is kept for older clients and is now the selected school entity (it used to be the first managed school).

`POST /api/v1/auth/switch-entity` `{ entityId }` (authentication only): validates the id against the account's CURRENT valid entities for the active role. Unknown, revoked, inactive, expired, another user's, or another kind of id: `403 ENTITY_NOT_AVAILABLE` (nothing disclosed). Same entity again = no-op.

## Enforcement (what "the entity has a real effect" means)

1. **Engine gate (Module 12).** `AuthorizationRequest.activeEntityId` comes from the verified session (`req.auth.activeEntityId`). For the entity-bound roles (`ENTITY_BOUND_ROLES` in `src/config/authorization.ts`: organization manager, region manager, school manager, teacher) a session without a valid entity is denied with `ENTITY_NOT_SELECTED`. `undefined` (no session: system jobs) is not gated; the owning module's own rules apply as before.
2. **Scope resolvers receive the entity** (`ScopeQuery.activeEntityId`) and narrow:
   - Organization Manager: only the selected organization (Module 13 resolver; Schools resolver).
   - School Manager / Teacher: only the selected school (`entityAllowsSchool`, `SchoolManagementAccess`).
   - Region Manager: the school must belong to the **assignment's organization** AND lie in the **assignment's unit or a descendant** (Module 41 ancestor chain). Assignments are never merged; the active one decides.
3. **`SchoolManagementAccess.canManage` (Module 16)** is the single "may this user manage this school as this role in this entity" answer used by Schools, Teachers, Parents, Students, Groups and Attendance. No module calls `isSchoolManager` for authorization any more (Attendance keeps it only as the school-manager fallback of its read check).
4. **Lists and services** follow the actor, not every link the user has: `listSchools` (organization / school / region area via `scopeUnitId` subtree and `schoolIds`), the Teacher's own groups (`listOwnGroups` narrowed to the selected school), reports (below).
5. **Create and move** (`SchoolService.createSchool`, `setAdministrativeUnit`): a Region Manager may create a school only in the organization of the ACTIVE assignment and in a unit inside its area, and may move a school only from inside the area to inside the area. Anything else: `403 SCHOOL_OUTSIDE_REGION_SCOPE`.
6. **Reports and exports** (`ReportScopeResolver`): Region Manager = `SCHOOLS` scope of the active assignment; Organization Manager = the selected organization; School Manager = the selected school; Teacher = their groups in the selected school; no entity = `NO_ACTIVE_ENTITY` (no scope). Every report endpoint and export already goes through this one resolver.

## Region Manager

One generic role. **What is managed is an assignment, not a role**: `region_manager_assignments` = user + organization + Module 41 administrative unit (+ assigned/revoked by and at, history, never deleted). The country's hierarchy (types, parent/child, terminal flags) is Module 41 data: nothing here knows Egypt, a level name or an id.

Rules enforced by `RegionManagerService`:

- **Eligible units:** usable (active, default scheme, in the organization's country) and of a **non-terminal** division type. Villages/localities are terminal (and not units of a management hierarchy): `400 ADMINISTRATIVE_UNIT_NOT_ASSIGNABLE`. There is no village manager and no locality-based assignment.
- **No overlap within one organization** for one user: the same unit, an ancestor or a descendant of an active assignment: `409 REGION_ASSIGNMENT_OVERLAP`. Different organizations may overlap geographically. Revoked rows never take part.
- **Concurrency:** every attempt first locks the `region_manager_locks` row of `(user, organization)` (`INSERT IGNORE` + `SELECT ... FOR UPDATE`) inside the transaction, then reads the user's active assignments and inserts; the unique index `(user, organization, unit, active)` is the last guard for the exact duplicate. **This design is only proven by `tests/db/region-managers.test.ts` on MariaDB; it was not executed by the author's environment (no database).**
- Assigning grants the `REGION_MANAGER` role when missing. Revoking keeps the role (a user cannot lose their last role, Module 09 `LAST_ACTIVE_ROLE`); the role alone grants nothing, because entities and scope come from ACTIVE assignments only.
- Events: `RegionManagerAssigned`, `RegionManagerRevoked` (ids only), with assigned/revoked actor and timestamps stored on the row.

### Who may manage assignments

Only the `ORGANIZATION_MANAGER` of that organization, acting in it (`schools.region-manager.assign|revoke|list`, scope target ORGANIZATION). MAIN_ADMIN, other organizations' managers, school managers, region managers and teachers are denied; the organization id of the URL is the only organization the call can affect, and revocation answers `404 REGION_ASSIGNMENT_NOT_FOUND` for another organization's assignment.

| Method and path | Permission |
|---|---|
| `POST /api/v1/organizations/{id}/region-managers` `{ userId, administrativeUnitId }` | `schools.region-manager.assign` |
| `GET /api/v1/organizations/{id}/region-managers` (active, paged) | `schools.region-manager.list` |
| `GET /api/v1/organizations/{id}/region-managers/history` | `schools.region-manager.list` |
| `DELETE /api/v1/organizations/{id}/region-managers/{assignmentId}` | `schools.region-manager.revoke` |

### Region Manager permissions (inside the active assignment only)

| Area | Permissions |
|---|---|
| Schools | list, read, create (validated unit), approve, reject, deactivate, reactivate, correct GPS, set administrative unit (validated both ends), assign/revoke School Manager |
| Users: teachers, parents | teachers create/list/read/remove school link; parents create/list/read/update/remove school link |
| Students | create, list, read, update, deactivate, reactivate, archive, history, list by parent |
| Groups | create, list, read, update, archive, assign teacher, history, list students, assign/unassign/move student, student assignments |
| Attendance | read session, read student, correct (not: record as teacher, teacher check-in) |
| Reports | every report type, on the schools of the active assignment |

**Not inherited:** any organization permission (settings, update, administrators, deactivate), assigning Region Managers, anything of MAIN_ADMIN. The Organization Manager itself keeps its existing, narrower permission set (schools and reports); "same operational permissions as the organization manager" was extended explicitly to the areas above by the owner.

## Legacy roles

`GOVERNORATE_MANAGER`, `CENTER_MANAGER`, `VILLAGE_MANAGER` are removed from the role catalog, the report mapping and the resolver. Migration `20261127100000-region-manager-model` (forward-only): no module ever stored the organization or area of such a manager, so **no legacy assignment can be mapped without inventing data**. Every ACTIVE legacy `user_roles` row is revoked (row kept, `role_code` unchanged, history preserved) and written to `legacy_role_migration_exceptions` (`user_id`, `legacy_role_code`, `source_assignment_id`, `reason = NO_ORGANIZATION_OR_AREA_RECORDED`, `migrated_at`) for the owner to re-assign through the new API. The role CHECK now accepts a legacy code only on a revoked row. Sessions whose active role was a retired code are cleared. Nothing is deleted; the legacy roles had no permission anywhere except report types that were denied for lack of an area.

## Geography data

The approved working model (Samalut = one Markaz with its 54 villages directly below it, no East/West split, no separate local hierarchy) is **data**, loaded through Module 41's seed mechanism. The 54 village names were not provided and are NOT seeded or invented here; the authorization work does not depend on them. Villages are terminal units and can never be management entities.

## Known limits (not hidden)

- Entity narrowing is implemented for Schools, Organizations, Teachers, Parents, Students, Groups, Attendance (route and read check) and Reports. Modules not listed in the approved scope (Exams, Payments, Subscriptions, Excel import, Evaluations, Memorization, Revision, Class Sessions manager actions) still decide School Manager / Teacher access by their own membership checks; they are covered by the engine gate (a session without a valid entity is denied) but a School Manager or Teacher with several schools is not yet narrowed to the selected one there. No Region Manager permission exists in those modules.
- `GET /organizations` (list) still lists every organization the manager administers (it is how the client shows the choices); reads of one organization and everything under it are narrowed to the selected one.
- Each authenticated request re-reads the entities of the active role (a few queries); cache only with explicit invalidation.

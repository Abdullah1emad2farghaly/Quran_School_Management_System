# Module 35 — History & Audit

Implements Master Specification §64 (AUDIT / HISTORY). **Status: IMPLEMENTED (0.48.0); locally verified by the project owner (confirmed 2026-11-17; no counts were provided, none are recorded here).**

## What it does
An immutable audit trail: every important change in the system leaves one record with **who** (`actorUserId`), **what** (`action`, `module`, `entityType`, `entityId`), **what changed** (`before`, `after`), **from where** (`ipAddress`, `userAgent`) and **when** (`timestamp`). Records are kept indefinitely. Nothing can change or delete them: there is no such endpoint, the module has no UPDATE/DELETE statement, and the table rejects both (see Database).

## How records are written
Modules do not call Module 35. They already publish domain events through the outbox; the handler `audit.record-domain-event` records the events listed in the **catalog** (`domain/value-objects/audit-catalog.ts`, 63 events; a catalog entry = event type → module label + action). An event not in the catalog is never audited. Delivery is at-least-once, so `event_id` is UNIQUE and a redelivery writes nothing. If recording fails, the outbox retries.
- **Actions** (closed list): CREATE, UPDATE, DELETE, ACTIVATE, DEACTIVATE, ROLE_CHANGE, APPROVE, REJECT, PAYMENT, WAIVER, RELATIONSHIP_CHANGE, STATUS_CHANGE, CORRECTION.
- **Not audited, by decision:** `EvaluationScoresUpdated` (approved Module 29 amendment, §64); `AuthSessionStarted/Revoked` (sign-in telemetry, not in §64); high-volume operational records and lifecycle ticks (`ClassSessionCreated/Started/Completed`, `AttendanceRecorded`, `MemorizationRecorded`, `RevisionRecorded`, `EvaluationRecorded`, `ExamStarted/Completed/Ended`) — their corrections are audited. Adding one is a one-line catalog change.
- **before / after:** exactly what the event already carries (approved decision: no other module was changed). `before` = the event's `previousX` fields (named `x`); `after` = the other payload fields except the actor (own column). Most events carry identifiers and statuses only, so `before` is null for them. Secrets and contact data (any key containing password, passcode, token, otp, secret, hash, nationalId, phone, email, endpoint, credential) are never copied. A snapshot over 16,000 characters is replaced by `{"truncated": true}`.
- **actor:** the verified caller in the event metadata (request context), else an actor id in the payload, else null (system-originated: schedulers, jobs).
- **ipAddress / userAgent (approved, additive change to Modules 00/05/06):** the request context now carries `req.ip` (trusted-proxy aware) and the sanitized `User-Agent` (control characters removed, at most 255 characters); `createDomainEvent` copies them into the event metadata (`DomainEventMetadata.ipAddress` / `.userAgent`, optional). Events created outside a request (jobs) carry neither. Events already waiting in the outbox before this version have no address; their audit records have null.
- **scope of a record:** `schoolId` / `organizationId` from the event payload; a School or Organization aggregate is its own scope; if only the school is known, the school's organization is added through the public contract of Module 16 (injected in `src/config/audit.ts`). A record with neither (identity, roles) is visible to the Main Admin only.

## Reading (HTTP, read-only) — approved decision
| Endpoint | Permission | Roles |
|---|---|---|
| `GET /api/v1/audit-logs` | `audit.log.list` | MAIN_ADMIN, ORGANIZATION_MANAGER, SCHOOL_MANAGER |
| `GET /api/v1/audit-logs/:id` | `audit.log.read` | same |

What a permitted caller sees depends on the session's **active role** (0.46.0): MAIN_ADMIN everything; ORGANIZATION_MANAGER the records whose `organizationId` is one of the organizations they administer (Module 13 `listAdministeredOrganizationIds`); SCHOOL_MANAGER the records whose `schoolId` is one of the schools they manage (Module 16 `listManagedSchoolIds`). TEACHER, STUDENT, PARENT, SUBSCRIPTION_COLLECTOR: no permission. GOVERNORATE/CENTER/VILLAGE managers: no permission (no scope link exists for them in the system). The visibility is applied inside every query, so filters can narrow but never widen; a record outside the caller's scope and an unknown id answer the same `404 AUDIT_RECORD_NOT_FOUND`. Responses are `Cache-Control: no-store`.
List: newest first (`sort=-timestamp` / `timestamp`), pagination, filters `module`, `action` (comma list), `entityType`, `entityId`, `actorUserId`, `organizationId`, `schoolId`, `from`, `to` (inclusive UTC calendar days). Fields: `id, actorUserId, action, module, entityType, entityId, before, after, ipAddress, userAgent, organizationId, schoolId, timestamp`.

## Database (migration `20261116100000-create-audit-logs.js`; no existing table changed)
`audit_logs`: id, `event_id` (unique), actor_user_id, action, module, entity_type, entity_id, before_json, after_json, ip_address, user_agent, request_id, organization_id, school_id, occurred_at, recorded_at (UTC, ms). No foreign keys (§14), no `updated_at`, no soft delete. Indexes on time, organization, school, entity, actor and module/action. BEFORE UPDATE and BEFORE DELETE triggers reject any change; if the database user cannot create triggers the migration still succeeds and prints a warning (the application never updates or deletes anyway) — grant TRIGGER and create `audit_logs_no_update` / `audit_logs_no_delete` (see the migration). Test and maintenance scripts therefore cannot delete audit rows.

## Limits
- Only what events carry: most records have no `before`. Richer before/after needs changes in the emitting modules (a separate approval).
- Events that were already in the outbox, or emitted before this version, are audited only if still unprocessed when the handler starts; there is no back-fill of history.
- Audit retention is indefinite; there is no purge.


## Release 0.49.0 (Module 34)
The catalog gained two events, `PaymentRecorded` and `PaymentReversed` (module `payments`, action `PAYMENT`), so it now lists 65 events. The reversal's reason, actor and time are also stored on the payment itself (spec §60). No other change to Module 35.

## Active-entity scope and actor names (0.72.0)
- An ORGANIZATION_MANAGER now sees ONLY the records of the session's ACTIVE organization and a SCHOOL_MANAGER only those of the ACTIVE school (still checked against the server's links on every request). Before, both saw the union of every organization / school their account was linked to. No entity, or one not held: empty list, 404 on read. `filter[organizationId]` / `filter[schoolId]` can only narrow. MAIN_ADMIN is unchanged (everything).
- New response field `actorName` (additive): the actor's CURRENT name from Module 08 (`IdentityService.findManyByIds`, one lookup per page, wired in `src/config/audit.ts`); null for a system event, an account without a name or an account that no longer exists. Never invented.
- Records that carry neither an organization nor a school (identity, roles, organization-less events) remain MAIN_ADMIN only: they cannot be attributed to an organization reliably.

## Readable names and bilingual entity types (0.74.0)
- New response fields (additive, `GET /audit-logs` and `GET /audit-logs/{id}`): `entityName`, `organizationName`, `schoolName` (current names, `null` when the entity/organization/school no longer exists, has no name, or the type has no name, e.g. Payment, Subscription) and `entityTypeName` `{ ar, en }` (`null` for an unknown/future type). `entityType`, `entityId`, `organizationId`, `schoolId`, `actorUserId` are unchanged: the stable values remain.
- Named types: Organization, School, Student, Parent, Teacher, Group, User. Labels for all 30 aggregate types: `src/modules/35-history-audit/domain/value-objects/audit-entity-types.ts` (a test reads every aggregate type declared in `src/modules` and fails if one has no label).
- Resolution: port `AuditNameDirectory` (Module 35), implemented in the composition root `src/config/audit-names.ts` (Module 35 still depends on no business module). One call per page, only with the ids of records the caller may already see, de-duplicated; users and groups batched; one read per distinct organization/school/student/parent/teacher id (at most the page size). A failing lookup leaves that name null; it never fails the request.
- The actor's phone is NOT added (it was not exposed before).

## 0.81.0
`UserPasswordReset`, `UserPhoneChanged` and `UserFullNameCorrected` are audited as `CORRECTION` (module `identity`, actor from the request context). They carry no school, so a School Manager's school-filtered list does not show them.

## 0.82.0
`ClassSessionSubstituteAssigned` and `ClassSessionSubstituteRemoved` are audited as `RELATIONSHIP_CHANGE` of module `sessions` (actor = the School Manager).

## 0.83.0
`ExamResultsApproved` is audited as `APPROVE` of module `exams` (actor = the School Manager).

## Readable records in Arabic or English (0.84.0, owner decision of 2026-12-13)
- **Names next to ids.** `beforeDetails` / `afterDetails`: every key of `before` / `after` as `{ field, label, value, displayValue }`. For an id (`studentId`, `absentStudentIds`, `parentId`, `teacherId`, `substituteTeacherId`, `groupId`, `groupIds`, `fromGroupId`, `toGroupId`, `schoolId`, `organizationId`, `userId`, `countryId`, and `subjectId` by its `subjectType`; also the students of `approvedResults`) `displayValue` is the CURRENT name; when the name can no longer be read it is the id. Ids of things without a name (sessions, slots, assignments, payments...) stay as recorded. Resolved in the same single lookup per page as 0.74.0, only for ids carried by records the caller may already see; `Country` through Module 14 (`GeographyService.getCountry`, wired in `src/config/audit.ts`).
- **Language.** The response carries ONE language, the request's `Accept-Language` (`ar` default, `en`), like the error messages: `language`, `actionLabel`, `moduleLabel`, `entityTypeLabel`, `description`, the field labels and the translated fixed values (statuses, roles, days, changed fields, reason codes, yes/no). Free text (a typed reason) and people's names are shown as written. The stable machine values (`action`, `module`, `entityType`, `before`, `after`, `entityTypeName {ar,en}`) are unchanged.
- **Sentence.** `description`: one sentence per audited event (catalog `domain/value-objects/audit-descriptions.ts`, every catalog event has Arabic and English; a unit test fails otherwise). It needs the event type, now stored in `audit_logs.event_type` (migration `20261213100000-audit-log-event-type`, additive, nullable); response field `eventType`. Records written before 0.84.0 have no event type (the trail is immutable, nothing is back-filled) and get a generic sentence "actor: action — type name".
- **Catalogs:** `domain/value-objects/audit-labels.ts` (actions, modules, every payload key — a unit test reads the event payload types and fails on a key without labels — and the fixed values). An unknown key or value (a future event) is shown as recorded, never a failing response.

## 0.93.0: revision syllabus
`RevisionSyllabusDefined` (CREATE), `RevisionSyllabusChanged` (UPDATE), `RevisionSyllabusStopped` (STATUS_CHANGE), module `revision`, with Arabic / English descriptions, the entity type `RevisionSyllabus` («منهج مراجعة») and the field label `syllabusId`. The assignments the syllabus gives are the ordinary `RevisionAssignmentDefined` records (actor = the School Manager who last set the syllabus).

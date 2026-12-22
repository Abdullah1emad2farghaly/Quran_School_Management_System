# Revision (Module 28)

**Status: IMPLEMENTED (0.36.0), NOT yet verified on the project owner's machine, not COMPLETED.** Master Specification §49 and §63 and the approved Module 28 business decisions of the project owner (2026-11-01): Revision follows the approved Module 27 rules, with the range-selection clarifications below.
**What I executed myself (sandbox without network, no `node_modules`):** the 35 service tests, 13 boundary tests and 20 range-resolver tests of this module (68/68 pass) with a minimal vitest-compatible runner and `tsx`, together with the 48 Module 27 unit tests and the Attendance unit tests (148/148 pass in total); a `tsc` run with the project's `tsconfig` plus `types: []` (no Module 28 type error beyond those caused by the missing `express` / `sequelize` / `vitest` / `@types/node` packages); a static check that the OpenAPI document and the router list the same 7 operations and that every documented error code is registered. **Not executed by me (needs your environment):** `npm run db:migrate`, the real `vitest`, `npm run typecheck`, `npm run build`, `npm run api:verify` (including the new conformance test `tests/api-docs/conformance/revision.test.ts`, which I could not run), `npm run test:db` (the written `tests/db/revision.test.ts`), `npm test`.

## What it does
The same as Module 27, for revision: the next-session **revision assignment** (defined by the session's Teacher during the session, final when it ends, history kept, carried forward), the students' **revision records** (assigned Teacher only, through Smart Guard, overlapping ranges valid, same-session correction with the original kept, never deleted), the owner-approved reads, and the public read `RevisionService.getScheduledRevision(sessionId)` for the future half-session reminder (Modules 31-34; nothing is notified here). Revision assignments and memorization assignments are independent (separate tables, permissions, events, endpoints); a session may have both, either or neither (§63). See `docs/MEMORIZATION.md` for the full list of rules; they apply unchanged.

## What is different: how a range is entered (approved decisions)
- **Form A, Start + Unit + Amount** `{ unit, start, amount, direction }` (+ `surah` for AYAHS). Units: AYAHS, PAGES, QUARTERS, SURAHS (**LINES is not offered for revision**: `REVISION_UNIT_NOT_SUPPORTED`). The meaning of `start`:
  - AYAHS: the ayah number inside `surah` (`surah` is required: `REVISION_SURAH_REQUIRED`).
  - PAGES: the Mushaf page number. QUARTERS: the quarter number (1-240). SURAHS: the surah number in Mushaf order. A separate `surah` is not allowed with these units (`REVISION_SURAH_NOT_ALLOWED`).
- **Form B, From Surah X to Surah Y** `{ fromSurah, toSurah }`: complete surahs, both ends included, forward when `fromSurah <= toSurah` and backward otherwise; translated to Module 22 as start = X, unit SURAHS, amount = |Y - X| + 1, direction. Exactly one form per request (`REVISION_RANGE_FORM_INVALID`).
- **Module 22 is not changed.** It anchors a range only at a surah/ayah, so `RevisionRangeResolver` (Module 28) turns a page or quarter number into the right anchor using the same read-only Module 21 lookup the engine itself reads (`getPage`, `listQuarters`, `getAyah`, ...), then asks Module 22 to calculate. Every record stores what was entered (`input`), the Module 22 request it became and the result.
- Evaluation compares the ayahs covered, so a range entered in one form fulfils an assignment entered in another when they cover exactly the same ayahs.

## Technical interpretations (NOT business rules; please confirm or change)
1. **Page anchor.** FORWARD from page P starts at the first ayah that BEGINS on P; BACKWARD from page P ends at the last ayah that ENDS on P. Module 22 counts "the page that contains the anchor" as the first one, so anchoring at an ayah that began on the previous page would count the wrong pages. In the official 604-page edition an ayah never crosses a page, so this only matters for data where it does (the test fixture has one such ayah, and the tests pin the behaviour).
2. **Quarter anchor.** FORWARD from quarter Q starts at the first ayah of Q; BACKWARD ends at its last ayah (the ayah before quarter Q+1 starts, or the last ayah of the Quran for quarter 240).
3. **Form B direction** is derived from the order of the two surahs (no separate direction field); X = Y is one surah.
4. **Assignment, evaluation and repeat rules** are exactly Module 27's, including its documented interpretations 1-7 (see `docs/MEMORIZATION.md`).
5. **Module 27 was reviewed against the approved rules before being reused:** no deviation from the approved decisions was found in its code (assignment window, finalization, history, group types, carry-forward, repeat, Smart Guard, correction window, reads, never-delete were all checked by its tests); the interpretations listed in its document are the only open points and were carried over unchanged rather than silently re-decided.
6. Module 28 does **not** import Module 27 (no coupling between the two modules); the shared shape was copied, not shared.

## API (`/api/v1/revision`, documented in Swagger)
**0.85.0 (owner decision of 2026-12-14):** reading a session, defining the next assignment and recording are done through ONE endpoint for memorization AND revision, Module 42 `/api/v1/recitation/sessions/{id}[/assignments|/records]` (see `docs/SESSION-RECITATION.md`), which calls this module's service UNCHANGED; the former `/revision/sessions/{id}...` endpoints were removed.
| Method | Path | Permission | Who |
|---|---|---|---|
| GET | `/students/{id}/records` | `revision.student.read` | SCHOOL_MANAGER (school), PARENT (own children) |
| PUT | `/assignments/{id}` | `revision.assignment.manage` | the session's TEACHER, defining session IN_PROGRESS |
| POST | `/assignments/{id}/cancel` | `revision.assignment.manage` | the session's TEACHER, defining session IN_PROGRESS |
| PUT | `/records/{id}` | `revision.record.correct` | the session's TEACHER + Smart Guard, until 30 minutes after the scheduled end |

## Database (migration `20261102100000-create-revision`, additive, no foreign keys to other modules)
`revision_assignments` (unique `(defined_in_session_id, subject_key, active_slot)`; the NULL-safe CHECK from the start, see Module 27 migration `20261101110000`), `revision_assignment_history` (append-only), `revision_records` (no uniqueness), `revision_correction_history` (append-only). Ranges are stored as JSON text (input + Module 22 request and result).

## Events (outbox)
`RevisionAssignmentDefined`, `RevisionAssignmentModified`, `RevisionAssignmentCancelled`, `RevisionRecorded`, `RevisionRecordCorrected` (identifiers only).

## Dependencies (public contracts only)
Modules 00, 02, 03, 04, 06, 12, 16, 18, 19, 20, 22 (range calculation and the `QuranRangeSource` type), 24, 25; the same set as Module 27. The Module 21 lookup is injected at composition (`src/config/revision.ts`), so Module 28's code imports no Module 21 file.

## Verify on your machine (in this order)
`npm run db:migrate` · `npm run typecheck` · `npm run test:unit` · `npm run test:integration` · `npm run api:verify` · `npm run test:db` · `npm test` · `npm run build`. Please send me any failing output.

## Remaining
- The conformance and DB tests are written but never executed by me.
- Page and quarter translation is tested against the hand-built mini Quran only; the real KFGQPC data (`tests/db/quran-range-engine.test.ts` style) has no Module 28 test yet. A quick manual check with the real data is worth doing (for example page 1 and 604, quarter 1 and 240, backward from page 2).
- Concurrency and the reminder itself: as in Module 27.

## Quran ayahs for the selection UI (0.45.0, approved 2026-11-11)
`GET /api/v1/revision/ayahs` (`getRevisionAyahs`): authenticated, permission `quran.structure.read` (the existing one; every assignable role; no new permission). It returns a page (default 20, max 100; `sort=-globalPosition` reverses) of **all** ayahs of the approved edition (`MADINAH_MUSHAF_HAFS_604`, 6236 ayahs) with Module 21's own `AyahDto` and the exact stored text. **Memorization and Revision return the same complete dataset**: no progress-based filtering, no student-specific structure; this endpoint changes no revision business rule (ranges, assignments and records are unchanged). The data is read through Module 21's public `QuranStructureLookup.listAyahs`; this module keeps no Quran data, table or query, and Module 21 does not depend on this module.

## Read contract for the reports (0.55.0, additive)
`RevisionService.summarizeForReport(query, tx?)` (public, read-only; type `RevisionReportLookup`) returns the records counted per school, group of the record, student and stored fulfilment state (`matches`: true / false / null) with the earliest session start, filtered by schools, groups, students and a half-open range of `session_scheduled_start` instants (`from` inclusive, `toExclusive` exclusive). An empty list matches nothing. A corrected record counts once with its current state. It creates and changes nothing and no existing rule of this module changed; the only consumer is Module 38's REVISION report (`docs/REPORT-MODULES.md`). No migration.

## BACKWARD = the order of the surahs (0.89.0, owner decision of 2026-12-15)
- **Meaning.** The direction is the ORDER OF THE SURAHS, never of the ayahs. FORWARD is unchanged. BACKWARD reads the start surah forward from the start ayah to the surah's end; what is left of the amount continues from the FIRST ayah of the PREVIOUS surah, and so on. Example: البقرة 280 + 10 ayahs BACKWARD = البقرة 280-286, then الفاتحة 1-3.
- **Start.** A surah-only start is the surah's FIRST ayah in both directions.
- **Units (BACKWARD).** Every unit is counted inside each surah: AYAHS; SURAHS (whole surahs, the start surah first); PAGES and QUARTERS (the part of a page / quarter that belongs to the surah counts as one, ending with the ayah on the last line of the final page / the last ayah of the final quarter, inside the surah); LINES (the surah's TEXT lines from the start ayah's first line, rounded out to the whole ayah, inside the surah).
- **Result.** `segments` are in READING order (surahs descending going BACKWARD); `first` / `last` / `end` are the first and last ayah READ; totals add up per segment (a page shared by two surahs counts in each). Past الفاتحة: `QURAN_RANGE_EXCEEDS_QURAN`.
- **Who decides the direction.** The GROUP's progression (Module 20) for every memorization and revision range (Modules 27, 28, 42); a `direction` sent with a range is ignored. Revision PAGES / QUARTERS start at the first ayah of the page / quarter in both directions; `{ fromSurah, toSurah }` keeps its own order.
- **History.** Stored ranges are snapshots: assignments and records saved before 0.89.0 keep the ayahs they were calculated with (Master Specification §42). Comparing a record with its assignment compares the ayahs, whatever their order.

## Record "as assigned" for the evaluation (0.90.0)
`RevisionService.recordAsAssigned(sessionId, userId, { gps, studentIds })` (public): records, for each student, the assignment SCHEDULED for the session (GROUP mode: the shared one; INDIVIDUAL: the student's own) with exactly that assignment's range (`matchesAssignment = true`), under the same rules as `recordRevision` (session's Teacher through Smart Guard, non-cancelled session, students currently in the group, the INDIVIDUAL conflicting-next-assignment rule, the `RevisionRecorded` event). A student with no scheduled assignment: nothing is written and the student is returned in `studentsWithoutAssignment`. A record of the session already fulfilling the same assignment: `ALREADY_RECORDED`, nothing new. Called only by Module 29 (`POST /evaluations/sessions/{id}/records` with `revisionAsAssigned: true`), inside its transaction.

## Ranges of several parts and the revision syllabus (0.93.0, owner decisions of 2026-12-20)
Example asked for by the owner: «منهج المراجعة سورة فاطر ومن سورة الجمعة إلى التحريم».

**1. A revision range of several parts (form C).** Everywhere a revision range is accepted (Teacher's assignment, records, corrections, the syllabus): `{ "parts": [ <form A or B>, ... ] }`, 1 to 10 parts, nothing else beside `parts`, no nested parts, and no two parts sharing an ayah (400 `REVISION_RANGE_PARTS_OVERLAP`; 400 `REVISION_RANGE_PARTS_INVALID` for an empty / too long / nested list). Each part is calculated by Module 22 exactly as on its own (and takes the group's progression like any range). The stored range keeps the parts (`range.parts`, `input.form = MULTI_PART`); `segments` lists the parts one after the other, `first` = first ayah of the first part, `last` = last ayah of the last part (NOT one stretch), `ayahCount` = the sum. One part = that part's ordinary range. A record fulfils an assignment when it covers exactly the same ayahs, entered in one part or several (adjacent pieces of one surah are merged before comparing). Notifications (Module 32) and the per-session report (Module 38) write the parts joined with " + ". Memorization is unchanged (one range).

**2. The revision syllabus.** Only the **School Manager** of the group's school sets it (`revision.syllabus.manage`, new): ONE for a GROUP-mode group (`studentId` absent), ONE per student of an INDIVIDUAL group (`studentId` required, student in the group). Content: `range` (the whole syllabus, any form including C) + the portion of each session `unit` (AYAHS, PAGES, QUARTERS, SURAHS) and `amount` (1-1000).
- `PUT /revision/groups/{id}/syllabus` defines it (CREATED) or changes it (CHANGED; UNCHANGED when the same range, unit and amount are sent). A change applies from the next portion: the position is kept when the range covers the same ayahs in the same order, otherwise it starts from the beginning.
- `POST /revision/groups/{id}/syllabus/stop` stops it (kept as STOPPED with its history); the Teacher then defines the revision assignments again.
- `GET /revision/groups/{id}/syllabi` (School Manager, the group's Teacher): the active ones. The session read (`GET /recitation/sessions/{id}`) also returns `revision.syllabi` and `revision.repeats`.
- **While a syllabus is active the Teacher does not define or modify revision assignments** (422 `REVISION_SYLLABUS_ACTIVE`; cancelling their own earlier one is still allowed). Memorization is not affected.

**3. The automatic assignment.** When a session is COMPLETED (Module 24's `ClassSessionCompleted`, handler `revision.syllabus-on-session-completed`, at least once and idempotent), for each active syllabus of the group (current learning mode; an INDIVIDUAL student must still be in the group) the system defines the assignment of the NEXT session as if defined in that session:
- the Teacher marked a repeat (and something was assigned for the session): the SAME assignment again, `origin = SYLLABUS_REPEAT` («إعادة» in the reports); the syllabus does not move;
- otherwise the next portion, `origin = SYLLABUS`, and the syllabus moves on. A portion may continue from one part into the next; the last one may be shorter; after the end the syllabus starts again from its beginning (`cycle` + 1). Units: AYAHS each ayah; SURAHS a run of the same surah; PAGES the ayahs that BEGIN on the same Mushaf page; QUARTERS the same quarter. A position inside a page / quarter / surah counts the rest of it as the first unit.
- The assignment is recorded as defined by the session's acting Teacher on behalf of the syllabus (`definedByUserId` = the School Manager who last set it) and raises the ordinary `RevisionAssignmentDefined` event, so the Parents are told exactly as for a Teacher's assignment.
- A subject that already has an ACTIVE assignment defined in that session (the Teacher's own, defined before the syllabus existed) gets nothing on top of it.

**4. The repeat (the group's Teacher).** `POST /recitation/sessions/{id}/revision-repeats` (Module 42, `revision.assignment.manage`), while the session is IN_PROGRESS: the whole group (GROUP mode, no `studentIds`) or chosen students (INDIVIDUAL, `studentIds`). Only where a syllabus is active (422 `REVISION_REPEAT_NO_SYLLABUS`) and something was assigned for this session (422 `REVISION_REPEAT_NOTHING_SCHEDULED`). `/cancel` withdraws it until the session ends (kept as CANCELLED). Marking again changes nothing.

**Interpretation to confirm (not decided by the owner):** after a session in which NO revision at all was recorded for the subject (GROUP: by nobody; INDIVIDUAL: for that student) and no repeat was marked, nothing is defined and the syllabus does not move: the assignment that was scheduled simply stays for the next actual session, exactly like after a cancelled or Teacher-absent session (existing rule). Without this, a session where the Teacher was absent or recorded nothing would silently skip a portion.

**Other technical choices:** the INDIVIDUAL "repeat the entire unfulfilled assignment" check (`REVISION_REPEAT_REQUIRED` / `REVISION_RECORD_CONFLICTS_WITH_NEXT_ASSIGNMENT`) applies to the Teacher's manual assignments only; an assignment given by a syllabus follows the Teacher's repeat mark. The syllabus history is append-only (`revision_syllabus_history`); the manager's changes are audited (`RevisionSyllabusDefined / Changed / Stopped`, Module 35 catalog).

**Database:** migration `20261220100000-revision-syllabus` (see `docs/DATABASE.md`). **Wiring:** `src/config/revision.ts` (`SequelizeRevisionSyllabusRepository`, `RevisionSyllabusPlanner`, `registerRevisionEventHandlers()` called in `src/app/server.ts` before `startOutbox()`).

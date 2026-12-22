# Module 42 — Session Recitation (0.85.0)

Owner decision of 2026-12-14: to make the Teacher's work easier, ONE endpoint records the memorization AND the revision of a session, with **no change to their logic**. Module 42 owns no rule, no data and no table: each part is done by Module 27 (`MemorizationService`) or Module 28 (`RevisionService`) exactly as their former separate endpoints did — the same validation, Smart Guard (ownership, time window, GPS), assignment windows, ranges (Modules 22 and 28), `matchesAssignment`, repeat rule, events, audit, notifications and error codes.

## API (`/api/v1/recitation`, documented in Swagger)
| Method | Path | Permissions (both) | Who | Replaces |
|---|---|---|---|---|
| GET | `/sessions/{id}` | `memorization.session.read` + `revision.session.read` | SCHOOL_MANAGER (school), the session's TEACHER | `GET /memorization/sessions/{id}`, `GET /revision/sessions/{id}` |
| POST | `/sessions/{id}/assignments` | `memorization.assignment.manage` + `revision.assignment.manage` | the session's TEACHER, session IN_PROGRESS | `POST /memorization/sessions/{id}/assignments`, `POST /revision/sessions/{id}/assignments` |
| POST | `/sessions/{id}/records` | `memorization.record.record` + `revision.record.record` | the session's TEACHER + Smart Guard | `POST /memorization/sessions/{id}/records`, `POST /revision/sessions/{id}/records` |

- **Request bodies.** Records: `{ gps, memorization?: [{ studentId, range }], revision?: [{ studentId, range }] }` — one GPS reading for the whole request; each list exactly the former `records` of its module (memorization ranges in Module 27's form, revision ranges in Module 28's forms). Assignments: `{ memorization?: [{ studentId?, range }], revision?: [{ studentId?, range }] }` — each item exactly the former request body; several items allowed (for example one per student of an individual group). A part that is absent or empty is skipped; nothing at all -> `RECITATION_NOTHING_TO_SAVE` (400).
- **Responses.** Each part keeps its former shape: GET `{ sessionId, memorization: SessionMemorization, revision: SessionRevision }`; records `{ sessionId, memorization: MemorizationBatchResult | null, revision: RevisionBatchResult | null }`; assignments (201) `{ sessionId, memorization: MemorizationAssignment[], revision: RevisionAssignment[] }`.
- **Everything or nothing (owner decision).** Both POST operations run in ONE transaction (the shared Unit of Work; Modules 27 and 28 nest their own transactions into it). If any part is refused, nothing of the request is saved, and the error is the owning module's, unchanged.
- **Unchanged and still on their modules:** modify / cancel an assignment (`PUT /memorization|revision/assignments/{id}`, `POST .../cancel`), correct a record (`PUT .../records/{id}`), the student reads (`GET .../students/{id}/records`) and the ayahs for the selection UI (`GET .../ayahs`).
- **Authorization.** Both former permissions on every route (the Authorization Engine with Module 20's MANAGEMENT/GROUP scope resolver, the group loaded server-side), then each module's own checks. No permission was added.
- **Boundaries.** Imports Modules 00, 04, 12, 20, 27 and 28 through `public/` only; no SQL, no repository, no migration (unit test `tests/unit/session-recitation`).

## BACKWARD = the order of the surahs (0.89.0, owner decision of 2026-12-15)
- **Meaning.** The direction is the ORDER OF THE SURAHS, never of the ayahs. FORWARD is unchanged. BACKWARD reads the start surah forward from the start ayah to the surah's end; what is left of the amount continues from the FIRST ayah of the PREVIOUS surah, and so on. Example: البقرة 280 + 10 ayahs BACKWARD = البقرة 280-286, then الفاتحة 1-3.
- **Start.** A surah-only start is the surah's FIRST ayah in both directions.
- **Units (BACKWARD).** Every unit is counted inside each surah: AYAHS; SURAHS (whole surahs, the start surah first); PAGES and QUARTERS (the part of a page / quarter that belongs to the surah counts as one, ending with the ayah on the last line of the final page / the last ayah of the final quarter, inside the surah); LINES (the surah's TEXT lines from the start ayah's first line, rounded out to the whole ayah, inside the surah).
- **Result.** `segments` are in READING order (surahs descending going BACKWARD); `first` / `last` / `end` are the first and last ayah READ; totals add up per segment (a page shared by two surahs counts in each). Past الفاتحة: `QURAN_RANGE_EXCEEDS_QURAN`.
- **Who decides the direction.** The GROUP's progression (Module 20) for every memorization and revision range (Modules 27, 28, 42); a `direction` sent with a range is ignored. Revision PAGES / QUARTERS start at the first ayah of the page / quarter in both directions; `{ fromSurah, toSurah }` keeps its own order.
- **History.** Stored ranges are snapshots: assignments and records saved before 0.89.0 keep the ayahs they were calculated with (Master Specification §42). Comparing a record with its assignment compares the ayahs, whatever their order.

## Revision repeat marks (0.93.0, owner decision of 2026-12-20)
- `POST /recitation/sessions/{id}/revision-repeats` and `POST /recitation/sessions/{id}/revision-repeats/cancel`: the session's Teacher marks / withdraws, while the session is IN_PROGRESS, that the REVISION assignment of this session must be repeated (GROUP mode: the whole group, no body; INDIVIDUAL: `{ "studentIds": [...] }`). Revision only, so the route passes `revision.assignment.manage` only; Module 28's `markRepeat` / `unmarkRepeat` apply their rules unchanged (syllabus required, something assigned, the window). Answer: `{ sessionId, repeats: [{ studentId, markedBy, markedAt }] }`.
- They are on this module because the session-level endpoints of Modules 27 / 28 were moved here in 0.85.0.
- `GET /recitation/sessions/{id}` now also returns `revision.syllabi` (the active syllabi) and `revision.repeats`; revision assignments carry `origin` (MANUAL / SYLLABUS / SYLLABUS_REPEAT) and `syllabusId`. A revision range may have several parts (`{ "parts": [...] }`). While a syllabus is active, a revision assignment in `POST .../assignments` is refused with 422 `REVISION_SYLLABUS_ACTIVE`. See `docs/REVISION.md` (0.93.0).

## 0.94.0 (owner decisions of 2026-12-21)
- `POST /recitation/sessions/{id}/memorization-repeats`: the memorization «إعادة» (`memorization.assignment.manage` only; Module 27 `repeatAssignment`). Answer `{ sessionId, assignments: [MemorizationAssignment] }` with `origin = REPEAT`. See `docs/MEMORIZATION.md` (0.94.0).
- `POST .../records` no longer needs a GPS reading (any `gps` sent is ignored); the time window and the session's Teacher are unchanged.

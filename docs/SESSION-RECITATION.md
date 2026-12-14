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

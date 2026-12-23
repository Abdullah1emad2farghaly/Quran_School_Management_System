# Module Map

41 modules, implemented in the order below (Master Specification §80–82). Competition is not included in V1.

| Phase | Modules |
|---|---|
| 1 Foundation | 00 Shared Kernel · 01 Configuration & Environment · 02 Database & Transaction Infrastructure · 03 Error & Localization · 04 Validation & API Standards · 05 Logging & Request Context · 06 Domain Events & Transactional Outbox · 07 File Infrastructure |
| 2 Security | 08 Identity Core · 09 Roles & Permissions · 10 Sessions & JWT · 11 OTP & Password Recovery · 12 Authorization Engine |
| 3 Organization | 13 Organization Core · 14 Geography · 15 Unified Address · 16 Schools |
| 4 People | 17 Parents · 18 Teachers · 19 Students |
| 5 Educational Structure | 20 Groups · 21 Quran Structure · 22 Quran Position & Range Engine · 23 Group Schedules · 24 Sessions |
| 6 Protected Educational Operations | 25 Smart Guard · 26 Attendance · 27 Memorization · 28 Revision · 29 Evaluations · 30 Exams |
| 7 Notifications / History | 31 Notifications Core · 32 Notification Rules · 35 History & Audit |
| 8 Financial | 33 Subscriptions · 34 Payments & Collection |
| 9 Import / Reporting / File Access | 36 Excel Import · 37 Reports Core · 38 Report Modules · 39 File / Excel Access Control |
| 10 Final Integration | 40 Integration & E2E |

**Permanent rule:** every module is complete only with its own REST API endpoints (routes, controllers/handlers, validation, tests and API documentation) as well as its schema, domain, application and infrastructure code. Module 16 (Schools) is the first module with business endpoints (schools and organization registration, which lives in Module 16 because it needs IAM, roles, Geography and Unified Address); see `docs/SCHOOLS.md`. **API documentation gate:** every endpoint must be documented in OpenAPI (Swagger UI at `/api-docs`) with its contract registered in `src/app/openapi/api-documents.ts` and verified by `npm run api:verify`; a module with undocumented or outdated endpoints cannot be COMPLETED (`docs/API-DOCUMENTATION.md`).

Each module lives in `src/modules/NN-name/` with `domain/`, `application/`, `infrastructure/`, `presentation/`, `public/`. Modules may depend on each other only through `public/` contracts, DTOs, and events.

**Addition (0.61.0, awaiting owner approval):** Module 41 *Administrative Geography* (`src/modules/41-administrative-geography/`) was added outside the original 40-module numbering, at the owner's request, as a data-driven global administrative hierarchy that sits beside Module 14. From 0.63.0 Modules 13 and 16 (organizations and schools) use it instead of Module 14; parents, students and teachers still use Module 14 through Module 15. See `docs/ADMINISTRATIVE-GEOGRAPHY.md`.

**0.85.0 (owner decision of 2026-12-14):** Module 42 *Session Recitation* (`src/modules/42-session-recitation/`): ONE endpoint (`/api/v1/recitation`) to read, record and assign the memorization AND the revision of a session. It owns no rule, data or table; it delegates unchanged to Modules 27 and 28 inside one transaction. See `docs/SESSION-RECITATION.md`.

**0.96.0 (owner decisions of 2026-12-23):** Module 43 *QSMS Intelligence* (`src/modules/43-intelligence/`), Phase 1: deterministic analytics (overview, rankings, comparisons, trends), proactive insights and configurable alert rules under `/api/v1/intelligence`. It reads facts only through Module 38's ReportService (Module 37 scope) and counts through Modules 16/18/19/20; it owns only its alert-settings tables. Phase 2 (self-hosted AI) is not built. See `docs/INTELLIGENCE.md` and `docs/INTELLIGENCE-INFRASTRUCTURE.md`.

**0.65.0:** Module 16 also owns the Region Manager assignment lifecycle (`REGION_MANAGER`); Module 10 owns the session's active role AND active entity; Module 12 enforces the entity in every decision; Module 41 stays the single source of the hierarchy. See `docs/REGION-MANAGER.md`.

# Quran School Management System

Multi-school / multi-branch Quran school management backend. Authoritative spec: `docs/MASTER-SPECIFICATION.md`.

## Stack
Node.js 20+, Express, TypeScript (strict), Sequelize + MySQL, express-validator, jsonwebtoken, bcryptjs, Vitest. BullMQ + Redis arrive with the outbox module.

## Setup
```bash
npm install
cp .env.example .env   # fill in values
npm run dev            # http://localhost:3000/api/v1/health
```

## Scripts
`npm run dev` · `build` · `start` · `typecheck` · `test` · `test:unit` · `test:integration` · `db:migrate` · `db:seed`

## Database
Create a MySQL database matching `DATABASE_NAME`, then `npm run db:migrate`. For a provider that requires TLS set `DATABASE_SSL=true` (see docs/CONFIGURATION.md); the default `false` is the plain local connection. Schema changes go through migrations in `database/migrations` only.

## API
Base path `/api/v1`. Localization: `ar` (default), `en`. See `docs/ARCHITECTURE.md`.

API documentation (Swagger UI): `http://localhost:3000/api-docs` (raw OpenAPI: `/api-docs.json`; enabled outside production, in production only with `API_DOCS_ENABLED=true`). Every endpoint must be documented and verified (`npm run api:verify`); see `docs/API-DOCUMENTATION.md`.

## Status
See `docs/IMPLEMENTATION-STATUS.md`. Currently: Foundation phase complete (Modules 00–07); Modules 08 (Identity Core), 09 (Roles & Permissions), 10 (Sessions & JWT) 11 (OTP & Password Recovery) and 12 (Authorization Engine) implemented; 13 (Main Organization) implemented; 14 (Geography) implemented; 15 (Unified Address: Parent Address validation) implemented; 16 (Schools and organization registration) completed and closed with its REST API (deferred items in docs/SCHOOLS.md); organizations are many, each with a country and its own address, and every school shares its organization's country; 17 (Parents), 18 (Teachers), 19 (Students) and 20 (Groups) implemented (docs/PARENTS.md, docs/TEACHERS.md, docs/STUDENTS.md, docs/GROUPS.md); Module 21 (Quran Structure) is COMPLETED (0.29.1; docs/QURAN-STRUCTURE.md; `npm run convert:quran`, `npm run import:quran`, `npm run verify:quran`); Module 22 (Quran Position & Range Engine) is COMPLETED (0.30.0; docs/QURAN-RANGE-ENGINE.md): a calculation over Module 21's data with no tables and no endpoint. Module 23 (Group Schedules) is COMPLETED (0.31.0; docs/GROUP-SCHEDULES.md): the weekly slots of a group, one per weekday, with no overlap in a Teacher's schedule. Module 24 (Class Sessions) is COMPLETED (0.32.0; docs/CLASS-SESSIONS.md): sessions are created by the system 15 minutes before a slot's start and move through their lifecycle automatically; the assigned Teacher may cancel with a reason. Module 25 (Smart Guard) is COMPLETED (0.33.0; docs/SMART-GUARD.md): a stateless service, no endpoint, that the protected Teacher actions call to check ownership, the session time window, the 50 m geofence and the 20 m GPS accuracy. Module 26 (Attendance) is TESTED (0.34.x; docs/ATTENDANCE.md). Module 27 (Memorization) is COMPLETED (docs/MEMORIZATION.md). Module 28 (Revision) is IMPLEMENTED (0.36.0; docs/REVISION.md) but not yet verified on the owner's machine: PRESENT/ABSENT per student and Teacher for a session, atomic batches through Smart Guard, School Manager corrections without GPS, append-only correction history, and a Teacher who does not check in (or cancels the session) recorded ABSENT by the system; locally verified by the owner (the owner's reported test results; not executed by me). After `npm run db:migrate`, `npm run seed:geography` loads Egypt and its 27 governorates (not a complete dataset). Fresh install: `npm run db:migrate`, `npm run seed:geography`, then `npm run bootstrap:main-admin` (creates the Main Organization, then the first Main Admin) and `npm run bootstrap:organization` to assign the Main Organization's country (Egypt, asks for confirmation; `-- --yes` for an approved scripted run). Existing installation: `npm run db:migrate`, `npm run seed:geography`, `npm run bootstrap:organization`. Authorization decisions: `docs/AUTHORIZATION-MATRIX.md`; first Main Admin: `npm run bootstrap:main-admin` (see `docs/AUTHORIZATION.md`).

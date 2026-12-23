# QSMS Intelligence (Module 43) — Phase 1

Module 43 lives in `src/modules/43-intelligence/`. It analyses the caller's authorized data and returns visualization-ready answers.

Phase 1 is the deterministic analytics engine, with proactive insights and configurable alert rules. No AI model is involved. Phase 2 (a self-hosted model through Ollama) will call these same operations as its only tools. See `docs/INTELLIGENCE-INFRASTRUCTURE.md`.

Owner decisions of 2026-12-23 (recorded as an approved amendment in the Master Specification):

- The AI is fully self-hosted (Ollama, an open model, no paid API) and data-minimized (pseudonymous ids).
- Rankings are per metric; no combined score is invented.
- Alerts are configurable and evidence-based, with no hardcoded threshold:
  - the Organization Manager sets the defaults;
  - School Managers may override them only when the organization allows it.
- Phase 1 (this module) comes first; Phase 2 follows once the AI server is ready.

## Architecture

```
HTTP /api/v1/intelligence  (presentation: routes, OpenAPI)
   │  verified session: user + ACTIVE role + ACTIVE entity (never from parameters)
   ▼
AnalyticsService · InsightService · AlertSettingsService   (application)
   │  role gate (ORGANIZATION_MANAGER, SCHOOL_MANAGER, TEACHER) + Module 37 scope
   ▼
IntelligenceReports  ──► Module 38 ReportService.evaluationFacts / attendanceReport
   │                      (authorized by Module 37 on EVERY call; §65 group of the record; §67 join date)
IntelligenceDirectory ─► Modules 16, 18, 19, 20 public contracts (current counts, lookups)
AlertSettingsRepository ► intelligence_alert_policies, intelligence_alert_rules (Module 43's only tables)
```

- **Facts.** Every evaluation and attendance figure is read through Module 38. That means Module 43 applies exactly the reports' authorization, student windows and historical groups.
  - Module 38 gained one read, `evaluationFacts`: the same authorized rows as the EVALUATION report, with exact integer sums, so groups and schools are aggregated without averaging averages.
  - The EVALUATION report's JSON is unchanged.
- **No other module's table is read.** No business module depends on Module 43, and there is no foreign key to another module.
- **Pure domain.** These parts of the domain are pure and unit-tested: the metric catalog, the aggregation, the calendar windows, the alert-rule catalog and the bilingual texts.

## Entities and metrics (`domain/value-objects/intelligence-metrics.ts`)

| Metric | Computed from | Unit |
|---|---|---|
| `MEMORIZATION_SCORE`, `REVISION_SCORE`, `PERFORMANCE_SCORE`, `TAJWEED_SCORE` | the arithmetic mean of every stored Module 29 score of the category (each out of 10), from the exact integer sum | POINTS |
| `ATTENDANCE_RATE` | PRESENT ÷ (PRESENT + ABSENT) × 100 of the Module 26 records: the students' records for STUDENT / GROUP / SCHOOL, the Teacher's own records for TEACHER | PERCENT |

The entities each role may analyse, always inside its Module 37 reporting scope:

- **Organization Manager:** SCHOOL, GROUP, STUDENT and TEACHER of the active organization. Drill-down goes organization → school → group → student.
- **School Manager:** GROUP, STUDENT and TEACHER of the active school.
- **Teacher:** GROUP and STUDENT of their current groups in the active school. Never schools or other teachers.

A Teacher has only `ATTENDANCE_RATE`: evaluations belong to students.

Attributing student scores to a teacher reliably would need the recorder of each evaluation in Module 29's aggregate. That is listed below as a missing capability, not approximated.

## Endpoints (`/api/v1/intelligence`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/catalog` | What the active role can analyse |
| GET | `/overview` | Overview of the scope or a drill-down (`schoolId`, `groupId`, `studentId`). See below. |
| GET | `/rankings` | A ranking of one entity type by ONE `metric`. See below. |
| GET | `/comparisons` | 2–10 `ids` of one type side by side on every metric of the type (each id checked against the scope) |
| GET | `/trends` | One value per calendar month (1–12 months, current month partial) for the scope or one entity |
| GET | `/insights` | Observations and alerts of the configured rules (`period` optional, THIS_MONTH) |
| GET | `/alert-settings` | The rule catalog (types and ranges only), the organization defaults, the policy and the school overrides with the rules in effect |
| PUT | `/alert-settings/organization` | Organization Manager: `allowSchoolOverride` and the organization DEFAULT rules (replaced as a whole) |
| PUT | `/alert-settings/schools/:schoolId` | The overrides of one school (replaced as a whole; empty = inherit). Organization Manager: any school of the organization. School Manager: their school, only while allowed. |

**`/overview`** returns:

- the current counts;
- the students' and teachers' attendance rates;
- the number of evaluations and the four category averages, each compared with the comparison window;
- a breakdown table per school, group or student.

**`/rankings`**:

- Without a `metric` it answers `CRITERION_REQUIRED`, with one suggestion per available metric.
- Equal values share a rank.
- `minRecords` is the caller's choice (default 1).
- It uses the standard pagination.

Every period is resolved by Module 37 (THIS_MONTH, LAST_MONTH, ACROSS_TIME, CUSTOM).

**The comparison window:**

- For a period that starts on the 1st and ends in the same month, it is the same days of the previous month, cut at that month's end.
- For any other dated period, it is a window of the same length ending the day before.
- ACROSS_TIME has none.

## The answer (contract 1.0, `domain/contracts/intelligence-result.ts`)

`contractVersion`, `analysisType`, `status` (`OK`, `INSUFFICIENT_DATA` or `CRITERION_REQUIRED`), `generatedAt`, `language`, `summary` (`text`, `source: TEMPLATE`), `scope`, `period`, `comparisonPeriod`, `methodology` (`entityType`, `metric`, `calculation[]`), `coverage`, `limitations[]`, `kpis[]`, `charts[]`, `tables[]`, `insights[]`, `suggestions[]`.

- **Charts** are generic (BAR, HORIZONTAL_BAR, LINE, AREA, PIE, DONUT), with axes, series and data points. They are not tied to any library.
- **Tables** have typed columns, stable row ids, ranks, sorting and pagination.
- **Suggestions** are runnable requests (path + query); the server checks the scope again when one is run.
- **Language.** Labels and template sentences follow the request locale (Arabic or English). Names are those the caller may see, resolved by the backend.

## Proactive insights (`application/services/insight-service.ts`)

**OBSERVATIONS** are the largest actual changes between the comparison window and the period:

- Levels: per school, group and student; a Teacher gets groups and students only.
- They are grouped per unit (score points / attendance points).
- `observationsPerDirection` is a display cap (default 3), not a threshold.
- They are never classified as a problem, and changes of exactly 0 are not listed.

**ALERTS** are only what matches an ENABLED rule that applies to the entity's school:

- Each alert has the rule code, its source (ORGANIZATION or SCHOOL), its parameter values, the metrics, the record counts, the period and a follow-up.
- No rule configured: no alert.
- Severity is always `null`, because no severity rule was approved.

Insights are computed on request: no cache (no bottleneck measured yet), no background job, no AI call.

**The rule catalog (`domain/value-objects/alert-rules.ts`)** holds types and ranges, never a value:

| Code | Parameters (all required) | Fires when |
|---|---|---|
| `EVALUATION_DECLINE` | `category` (ALL or one category), `minChangePoints` (0.01–10), `minScoresEachPeriod` (≥1), `levels` (STUDENT/GROUP/SCHOOL) | the average fell by at least `minChangePoints`, with at least `minScoresEachPeriod` scores in EACH window |
| `EVALUATION_IMPROVEMENT` | same | the average rose by at least `minChangePoints` |
| `HIGH_ABSENCE_RATE` | `minAbsenceRatePercent` (0.01–100), `minRecords` (≥1), `levels` | absent ÷ recorded × 100 ≥ the value, with at least `minRecords` records |
| `ABSENCES_IN_PERIOD` | `minAbsences` (≥1) | a student has at least that many ABSENT records in the period (a count, NOT consecutive absences) |
| `ATTENDED_WITHOUT_EVALUATION` | `days` (1–365) | in the last `days` days (ending today) a student attended at least once and has no evaluation |

**Which rules apply in a school:**

1. Start from the organization defaults.
2. Each default is replaced by the school's override of the same code, but ONLY while `allowSchoolOverride` is true.
3. A stored override is kept, not applied, while the permission is off.

**Settings changes:**

- Every change is one transaction with an outbox event (`IntelligenceAlertPolicyChanged`, `IntelligenceAlertRulesChanged`), audited by Module 35. The payloads hold ids and rule codes only.
- Teachers cannot read or change settings (403 `INTELLIGENCE_SETTINGS_NOT_ALLOWED`).

## Errors

| Code | Status | Meaning |
|---|---|---|
| `INTELLIGENCE_NOT_ALLOWED` | 403 | The role has no Intelligence |
| `INTELLIGENCE_ENTITY_NOT_ALLOWED` | 403 | The role may not analyse that entity type |
| `INTELLIGENCE_METRIC_NOT_APPLICABLE` | 400 | The metric does not exist for the type |
| `INTELLIGENCE_COMPARISON_IDS_INVALID` | 400 | Not 2–10 different ids |
| `INTELLIGENCE_TREND_SUBJECT_INVALID` | 400 | Only one of `entityType` / `entityId` was sent |
| `INTELLIGENCE_ALERT_RULE_INVALID` | 400 | Unknown, repeated, or a missing / extra / out-of-range parameter (`details.code`, `details.field`) |
| `INTELLIGENCE_SETTINGS_NOT_ALLOWED` | 403 | Not a manager |
| `INTELLIGENCE_SCHOOL_OVERRIDE_DISABLED` | 422 | The organization does not allow school overrides |

The report errors pass through unchanged: `REPORT_NOT_ALLOWED`, `REPORT_SCOPE_FORBIDDEN` and the period errors.

## Missing capabilities and decisions (not implemented, not approximated)

1. **Teacher ranking by their students' results.** This needs the recorder of each evaluation in Module 29's report aggregate: an additive read in Module 29, plus an owner decision that this indicator may be shown.
2. **A composite overall score.** Its formula and weights would need to be approved business rules.
3. **Consecutive absences** (by session order). Only counts in a period exist today.
4. **Statistical anomaly detection** (for example deviation from an entity's own history). The method and its parameters need approval; Phase 1 shows observations only.
5. **Severity levels for alerts.** No severity rule exists.
6. **Region Managers and Parents.** They have no Intelligence (not requested); adding them is a decision.
7. **Rate limiting.** Phase 1 endpoints are read-only like the reports and use no AI, so no rate limit is added. Phase 2's conversation endpoint has a daily quota and concurrency limits.
8. **Phase 2 (conversation).** Implemented in 0.97.0: see `docs/INTELLIGENCE-AI.md`. The AI server and the model choice are still pending.

## Tests

All under `tests/`:

| File | What it covers |
|---|---|
| `unit/intelligence/analytics-engine.test.ts` | Roles, scope, entity switching, exact accuracy, ties, minRecords, pagination, CRITERION_REQUIRED, INSUFFICIENT_DATA, comparisons, trends, language |
| `unit/intelligence/insights-and-alert-settings.test.ts` | Observations, every rule, school overrides, teacher scope, validation, audit events |
| `unit/intelligence/intelligence-real-sources.test.ts` | The real ReportService and scope resolver: the same numbers as the EVALUATION report, join-date windows |
| `unit/intelligence/intelligence-boundaries.test.ts` | Public contracts only, own tables only, no AI call; calendar windows |
| `api-docs/conformance/intelligence.test.ts` | Every documented operation |
| `db/intelligence-alert-settings.test.ts` | The real database |

# QSMS Intelligence — Phase 2: the self-hosted AI assistant (0.97.0)

Phase 2 adds a conversation layer on top of Module 43's Phase 1 analytics engine. Phase 1 is unchanged and remains the single source of every figure.

Owner decisions (2026-12-23):

- **Runtime:** self-hosted only (Ollama, open models, no paid AI service).
- **The model's role:** it interprets the question and may phrase the explanation under conditions.
- **Limits:** at most 30 questions per user in any 24 hours. Conversations are deleted after 90 days without activity.
- **Storage:** only the question and the executed request are stored.

See also `docs/INTELLIGENCE.md` (Phase 1) and `docs/INTELLIGENCE-INFRASTRUCTURE.md` (server, network, benchmark).

## Status

| Part | State |
|---|---|
| Provider abstraction, Ollama adapter, limiter | Implemented. Tested with a fake `fetch` and a scripted runtime; **not tested against a real Ollama server** |
| Allowlisted tools, strict parser, references, phrasing guard, conversation service, endpoints, OpenAPI, migration | Implemented and tested (unit + pipeline tests; conformance and DB tests written, run by `npm test` / `npm run test:db`) |
| AI server (Oracle) | **Pending provisioning**: not provisioned, nothing installed |
| Model | **Pending selection**: run the benchmark (below) on the real server, then set `QSMS_AI_MODEL` |
| Understanding of Arabic / Egyptian / English by a real model | **Not measured yet.** The tests prove the backend side only. |

## How a question is answered

```
POST /api/v1/intelligence/conversations/{id}/messages   {"text":"مين أفضل 10 طلاب في الحفظ؟"}
 1. verified session → Intelligence role + Module 37 scope (403 otherwise); the conversation must belong to the SAME user, role and active entity (404 otherwise)
 2. daily quota (429) and one question at a time per user (409)
 3. model call #1 (interpret): system prompt (tools, metrics, allowed entity types, aliases of earlier entities, previous request; NO data) + recent turns
    → ONE JSON object: {"action":"TOOL","tool":"rankings","args":{...}} | {"action":"CLARIFY",...} | {"action":"UNSUPPORTED"}
 4. strict parsing (allowlisted tools, keys, values) → else AI_INVALID_OUTPUT
 5. references resolved by the BACKEND: aliases (ST3, G1, S2, T1) and typed names, only among this conversation's entities; a school name also among the caller's OWN
    schools. A raw id, an unknown alias or another organization's school → REFERENCE_NOT_FOUND
 6. the request runs through the Phase 1 services with the CURRENT session → Module 43, 37 and 38 authorize it again (403 → ACCESS_DENIED)
 7. model call #2 (phrase, optional): the facts with ALIASES only (labels, numbers, positions; no names, no ids) → 1-3 sentences;
    shown only if every number and alias is in the facts, then aliases are replaced by the names the caller may see; else the template sentence
 8. stored: the question, the status, the executed tool and arguments, the updated aliases (ids + one-way name keys)
```

**The model:**

- never sees an id, a table, SQL or a credential;
- never chooses the scope;
- never produces a number that reaches the user unchecked.

A ranking without a metric keeps Phase 1's `CRITERION_REQUIRED`.

## Endpoints (`/api/v1/intelligence`, Intelligence roles only)

| Method | Path | Purpose |
|---|---|---|
| GET | `/ai/status` | AI availability (checked at most every 30 s), model, the caller's quota, retention; `analytics.available` is always true |
| POST | `/conversations` | Start a conversation (optional `title`) |
| GET | `/conversations` | My conversations in the active role and entity (paginated) |
| GET | `/conversations/{id}` | Questions and, per answer, the status and executed request |
| DELETE | `/conversations/{id}` | Delete it and its messages |
| POST | `/conversations/{id}/messages` | Ask (`text`, 1–1000 characters) |
| GET | `/conversations/{id}/messages/{messageId}/result` | Recompute a stored answer with the CURRENT permissions (no AI call) |

### The answer (`IntelligenceConversationTurn`)

```json
{
  "conversationId": "…",
  "userMessage": { "id": "…", "text": "…", "language": "ar", "createdAt": "…" },
  "assistantMessage": {
    "id": "…", "status": "ANSWERED", "language": "ar",
    "text": "…", "textSource": "AI",
    "tool": { "name": "rankings", "arguments": { "entityType": "STUDENT", "metric": "MEMORIZATION_SCORE", "period": "THIS_MONTH", "limit": 10 } },
    "result": { "contractVersion": "1.0", "kpis": [], "charts": [], "tables": [], "insights": [], "suggestions": [] },
    "errorCode": null, "createdAt": "…"
  },
  "ai": { "available": true, "model": "…" },
  "quota": { "limit": 30, "used": 3, "remaining": 27 }
}
```

- `result` is the Phase 1 contract 1.0. It holds the title, criterion, period, ranking table, KPIs, charts, insight cards, alerts with evidence, and follow-up suggestions. The frontend renders it exactly like the analytics pages.
- `text` is separate from the facts. `textSource` says who wrote it: `AI` (the model's checked phrasing) or `TEMPLATE` (a fixed sentence).

**Statuses:**

| Status | Meaning | `result` |
|---|---|---|
| `ANSWERED` | The analytics answer | Present, except for the catalog |
| `CLARIFICATION_NEEDED` | A short question back, checked for numbers | null |
| `UNSUPPORTED` | Outside the analytics, a request to change data, or an attempt to get instructions or other organizations | null |
| `REFERENCE_NOT_FOUND` | The entity could not be identified | null |
| `ACCESS_DENIED` | Outside the current access | null |
| `INVALID_REQUEST` | For example, a teacher score metric | null |
| `AI_UNAVAILABLE` / `AI_TIMEOUT` / `AI_BUSY` / `AI_INVALID_OUTPUT` | The AI failed | null |

AI failures answer 200 with their status, never with an invented answer. Only questions that called the model count in the quota: DISABLED, UNAVAILABLE and BUSY are not counted.

Errors: `INTELLIGENCE_MESSAGE_INVALID` (400), `INTELLIGENCE_CONVERSATION_NOT_FOUND` / `INTELLIGENCE_MESSAGE_NOT_FOUND` (404), `INTELLIGENCE_AI_REQUEST_IN_PROGRESS` (409), `INTELLIGENCE_AI_QUOTA_EXCEEDED` (429 + Retry-After), plus the Phase 1 403s.

## Allowlisted tools

These are the only things the model may request:

| Tool | Runs | Arguments |
|---|---|---|
| `catalog` | the role's entity types and metrics | none |
| `overview` | `AnalyticsService.overview` | `period`, `school?`, `group?`, `student?` |
| `rankings` | `AnalyticsService.ranking` | `entityType`, `metric?`, `period`, `order`, `limit` (1–100), `minRecords`, `school?`, `group?` |
| `comparisons` | `AnalyticsService.comparison` | `entityType`, `entities` (2–10 references), `period` |
| `trends` | `AnalyticsService.trend` | `metric`, `months` (1–12), `entityType?` + `entity?` |
| `insights` | `InsightService.insights` | `period` |

- They are direct service calls, not HTTP to itself.
- Alert settings are not a conversation tool: they are configuration, not analytics.
- Any other tool, key, value, raw id or SQL-looking argument is refused.

## Memory and privacy

The conversation's `context_json` holds only:

- ids;
- aliases;
- the entity's position in the last answer;
- one-way name keys (SHA-256 of the normalized name), so that a name the user types can be matched without storing names;
- the last executed request (ids).

It holds no scores and no names. It is never an authorization: every id is authorized again on every call.

- Conversations are isolated per user, role and active entity. Switching the active entity shows a separate list.
- Messages store the user's question and, for answers, only the status, tool and arguments.
- Results are recomputed on demand with the current permissions.
- Retention: a conversation is deleted with its messages after `QSMS_AI_CONVERSATION_RETENTION_DAYS` (90) days without activity. The deletion happens on the user's next request (serverless-safe) and is also enforced on read. The user can delete at any time.

## Reliability

- **Timeout:** `QSMS_AI_TIMEOUT_MS`, per model call.
- **Limiter:** `QSMS_AI_MAX_CONCURRENCY` (1) running and `QSMS_AI_MAX_QUEUE` (4) waiting per process; beyond that the answer is `AI_BUSY`. On several serverless instances each one has its own limiter; the per-user "one question at a time" check is also per instance. The quota is in the database and is global.
- **When the AI is off** (`QSMS_AI_ENABLED=false`), the conversation endpoints answer `AI_UNAVAILABLE` and every Phase 1 endpoint works.
- **When phrasing fails** (timeout, invalid output, or the guard refuses it), the answer still comes back, with the template text.

## Configuration (`.env.example`)

| Variable | Default | Meaning |
|---|---|---|
| `QSMS_AI_ENABLED` | false | Turns the AI on |
| `QSMS_AI_BASE_URL` | — | The authenticating proxy in front of Ollama; https in production |
| `QSMS_AI_TOKEN` | — | Secret, ≥ 32 characters in production; redacted from logs |
| `QSMS_AI_MODEL` | — | The model name in Ollama |
| `QSMS_AI_TIMEOUT_MS` | 120000 | Per model call |
| `QSMS_AI_MAX_CONCURRENCY` | 1 | Model calls at once per process |
| `QSMS_AI_MAX_QUEUE` | 4 | Calls waiting per process |
| `QSMS_AI_DAILY_MESSAGES_PER_USER` | 30 | Questions per user in any 24 hours |
| `QSMS_AI_PHRASING` | true | Lets the model phrase the explanation |
| `QSMS_AI_CONVERSATION_RETENTION_DAYS` | 90 | Days without activity before deletion |

## Model benchmark

The candidates are small open models (for example Qwen3 1.7B / 4B). Check each one's license for commercial use before choosing.

1. Provision and secure the AI server as described in `docs/INTELLIGENCE-INFRASTRUCTURE.md`.
2. Install Ollama and pull the candidates. This needs explicit approval.
3. For each candidate, run:

   ```
   QSMS_AI_BASE_URL=https://ai.example.org QSMS_AI_TOKEN=… QSMS_AI_MODEL=<candidate> npm run ai:benchmark -- --repeat 2 --json bench-<candidate>.json
   ```

   This sends exactly the backend's prompt and output schema for the 35 representative questions in `tests/fixtures/intelligence-ai-cases.ts`:

   - Modern Standard Arabic, Egyptian Arabic, English and mixed;
   - follow-ups;
   - out-of-scope and injection attempts.

   It reports:

   - valid-JSON rate;
   - correct-request rate (overall and per language);
   - latency p50 / p95 / max.

4. Also record the peak memory (`ollama ps`) and `free -m` during the run.
5. Choose the smallest model whose correct-request rate and p95 latency are acceptable. That threshold is a decision to take with the results. Then set `QSMS_AI_MODEL` and `QSMS_AI_ENABLED=true`.

## Tests

All under `tests/`, with no live model:

| File | What it covers |
|---|---|
| `unit/intelligence/conversation-service.test.ts` | Arabic and English, phrasing guard, CRITERION_REQUIRED, follow-ups ("top five", "compare them with last month"), every tool, raw ids / unknown aliases / other organizations refused, teacher and school-manager scope, isolation per user / role / entity, permissions re-checked on every call and on recompute, AI down / slow / busy / garbage, clarification, quota, one-at-a-time, limiter, storage without names or figures, retention, validation |
| `unit/intelligence/ai-runtime-and-guards.test.ts` | Ollama adapter (fake fetch): request shape, token header, error mapping, timeout, health; the strict parser; the number / alias guard with Arabic-Indic digits; reference resolution |
| `unit/intelligence/ai-cases.test.ts` | The 35 representative questions through the real pipeline with the expected request |
| `unit/configuration/config-ai.test.ts` | AI settings, validation, redaction |
| `api-docs/conformance/intelligence.test.ts` | All 16 operations of Module 43, against the documentation |
| `db/intelligence-conversations.test.ts` | The real database |

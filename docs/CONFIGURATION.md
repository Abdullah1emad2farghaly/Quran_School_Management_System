# Configuration

Owned by Module 01 (`src/modules/01-configuration`). `.env` / `process.env` is read in exactly one place, `src/config/env.ts`; everything else receives a typed, validated, immutable `AppConfig`.

On any invalid value the server refuses to start and prints **all** problems at once (variable names only, never values).

| Variable | Default | Rules |
|---|---|---|
| NODE_ENV | development | development, test, production |
| PORT | 3000 | 1–65535 |
| CORS_ORIGINS | (empty = browsers denied) | comma-separated `scheme://host[:port]`; no path, no `*` |
| APP_TIMEZONE | Africa/Cairo | valid IANA timezone |
| DEFAULT_LOCALE | ar | ar, en |
| LOG_LEVEL | info (silent when NODE_ENV=test) | silent, error, warn, info, debug |
| DATABASE_HOST / PORT | 127.0.0.1 / 3306 | port 1–65535 |
| DATABASE_NAME / USER / PASSWORD | empty | **required in production** |
| DATABASE_SSL | `false` | `true` or `false`. `true` = TLS to the database (needed by managed providers such as Enzonic). Certificate AND hostname are always verified; there is no setting to turn that off |
| DATABASE_SSL_CA | empty | optional path to a PEM CA file (relative paths resolve against the working directory). Leave empty when the provider's certificate is already trusted by Node.js. Used only when `DATABASE_SSL=true`; a missing, empty, oversized (> 1 MiB) or non-PEM file stops the start with a clear message |
| DATABASE_CONNECT_TIMEOUT_MS | `10000` | 1000–120000. How long a new connection may take; raise it (e.g. 30000) if the provider's database needs time to wake up. At the default nothing is passed to the driver |
| JWT_ACCESS_SECRET / JWT_REFRESH_SECRET | empty | **required in production**, ≥ 32 chars, must differ |
| VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT | empty | Web Push (Module 31): all three or none; none = push disabled, in-app notifications still work. Generate with `npx web-push generate-vapid-keys`. The private key is a secret (redacted in logs). Subject: `mailto:` or `https:` |
| QSMS_AI_ENABLED / QSMS_AI_BASE_URL / QSMS_AI_TOKEN / QSMS_AI_MODEL | false / empty | 0.97.0, QSMS Intelligence Phase 2: the SELF-HOSTED AI (Ollama behind an authenticating proxy). When enabled, the model and an http(s) URL are required; in production the URL must be https (except localhost) and the token at least 32 characters. The token is a secret (redacted in logs). See docs/INTELLIGENCE-AI.md |
| QSMS_AI_TIMEOUT_MS / QSMS_AI_MAX_CONCURRENCY / QSMS_AI_MAX_QUEUE | 120000 / 1 / 4 | Per model call, and the per-process limit (beyond it: AI_BUSY) |
| QSMS_AI_DAILY_MESSAGES_PER_USER / QSMS_AI_PHRASING / QSMS_AI_CONVERSATION_RETENTION_DAYS | 30 / true / 90 | Owner decisions of 2026-12-23: questions per user in any 24 h; the model may phrase the explanation (checked); conversations deleted after this many days without activity |
| SOCKET_IO_ENABLED / SOCKET_IO_PATH / SOCKET_IO_PING_INTERVAL_MS / SOCKET_IO_PING_TIMEOUT_MS / SOCKET_IO_MAX_CONNECTIONS_PER_USER | true / `/socket.io` / 25000 / 20000 / 20 | Real-time notifications over Socket.IO (Module 31, see `docs/NOTIFICATIONS.md`). Portable: same HTTP server, no hosting-specific value. `false` = Web Push and the notification APIs only. |
| OTP_HMAC_SECRET | empty | **required in production**, ≥ 32 chars, must differ from both JWT secrets (dedicated key for OTP / reset-token hashing) |
| OTP_SENDER | disabled | `disabled` or `dev-file` (development only; rejected in production) |
| TRUSTED_PROXIES | empty (none trusted) | comma-separated IPs, CIDR ranges or `loopback`/`linklocal`/`uniquelocal`; `true`, hop counts, `*` and `/0` ranges are rejected |
| API_DOCS_ENABLED | `true` outside production, `false` in production | `true` or `false`. Serves Swagger UI at `/api-docs` and the raw OpenAPI document at `/api-docs.json` (see `docs/API-DOCUMENTATION.md`); production exposure requires an explicit `true` |
| REDIS_HOST / PORT | 127.0.0.1 / 6379 | port 1–65535 |
| FILE_STORAGE_PATH | ./storage | |
| MAX_FILE_SIZE | 10485760 | positive integer (bytes) |

Use `redactConfig(config)` whenever configuration must be logged.

Note: `database/config.cjs` (sequelize-cli) reads the same `DATABASE_*` variables directly because the CLI runs outside the app. Its TLS and timeout rules live in `database/ssl.cjs`, which mirrors the application's (`02-database/.../database-ssl.ts` and `sequelize-options.ts`); `tests/unit/database/database-ssl-parity.test.ts` fails if the two drift apart. With `DATABASE_SSL=false` (or unset) neither path adds any TLS option: the local XAMPP/MariaDB setup is unchanged.

At startup (server only) a **warning, never a blocker**, is logged when `NODE_ENV=production`, the database host is not a loopback address and `DATABASE_SSL=false`; another when `DATABASE_SSL_CA` is set while TLS is off.

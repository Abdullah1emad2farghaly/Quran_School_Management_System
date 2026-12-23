import { isIP } from 'node:net';
import { ConfigurationError } from '../../domain/errors/configuration-error';
import { isLocale, type Locale } from '../../domain/value-objects/locale';
import { LOG_LEVELS, isLogLevel, type LogLevel } from '../../domain/value-objects/log-level';
import type { AppConfig, NodeEnvironment, OtpSenderKind } from '../../application/dto/app-config';

export type EnvSource = Readonly<Record<string, string | undefined>>;

const NODE_ENVIRONMENTS: readonly NodeEnvironment[] = ['development', 'test', 'production'];
const MIN_PRODUCTION_SECRET_LENGTH = 32;
const OTP_SENDERS: readonly OtpSenderKind[] = ['disabled', 'dev-file'];
const PROXY_KEYWORDS = ['loopback', 'linklocal', 'uniquelocal'];
const DEFAULT_MAX_FILE_SIZE = 10 * 1024 * 1024;
const DEFAULT_DATABASE_CONNECT_TIMEOUT_MS = 10_000;
const MAX_DATABASE_SSL_CA_PATH_LENGTH = 1024;

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * A trusted proxy is an explicit IP, a CIDR range, or one of Express' named ranges. "true", hop counts, "*" and
 * "match everything" ranges (/0) are rejected: they would let any client forge X-Forwarded-For.
 */
function isValidTrustedProxy(entry: string): boolean {
  if (PROXY_KEYWORDS.includes(entry)) return true;
  const parts = entry.split('/');
  if (parts.length > 2) return false;
  const version = isIP(parts[0] ?? '');
  if (version === 0) return false;
  if (parts.length === 1) return true;
  const prefix = parts[1] ?? '';
  if (!/^\d+$/.test(prefix)) return false;
  const bits = Number(prefix);
  return bits >= 1 && bits <= (version === 4 ? 32 : 128);
}

function isValidOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin;
  } catch {
    return false;
  }
}

/**
 * Builds and validates configuration from an environment-like source.
 * Pure: it never reads process.env or files itself, so it is fully testable.
 * Collects ALL problems and throws one ConfigurationError.
 */
export function loadConfig(source: EnvSource): AppConfig {
  const issues: string[] = [];

  /** Trimmed value; empty string counts as unset. */
  const read = (name: string): string | undefined => {
    const v = source[name]?.trim();
    return v ? v : undefined;
  };

  const readInt = (name: string, fallback: number, min: number, max: number): number => {
    const raw = read(name);
    if (raw === undefined) return fallback;
    if (!/^\d+$/.test(raw)) {
      issues.push(`${name}: must be an integer`);
      return fallback;
    }
    const n = Number(raw);
    if (n < min || n > max) {
      issues.push(`${name}: must be between ${min} and ${max}`);
      return fallback;
    }
    return n;
  };

  // NODE_ENV
  const rawNodeEnv = read('NODE_ENV') ?? 'development';
  let nodeEnv: NodeEnvironment = 'development';
  if ((NODE_ENVIRONMENTS as readonly string[]).includes(rawNodeEnv)) {
    nodeEnv = rawNodeEnv as NodeEnvironment;
  } else {
    issues.push(`NODE_ENV: must be one of ${NODE_ENVIRONMENTS.join(', ')}`);
  }
  const isProduction = nodeEnv === 'production';

  // Locale
  const rawLocale = read('DEFAULT_LOCALE') ?? 'ar';
  let defaultLocale: Locale = 'ar';
  if (isLocale(rawLocale)) defaultLocale = rawLocale;
  else issues.push('DEFAULT_LOCALE: must be a supported locale (ar, en)');

  // Log level
  const rawLogLevel = read('LOG_LEVEL') ?? (nodeEnv === 'test' ? 'silent' : 'info');
  let logLevel: LogLevel = 'info';
  if (isLogLevel(rawLogLevel)) logLevel = rawLogLevel;
  else issues.push(`LOG_LEVEL: must be one of ${LOG_LEVELS.join(', ')}`);

  // Timezone
  const timezone = read('APP_TIMEZONE') ?? 'Africa/Cairo';
  if (!isValidTimezone(timezone)) issues.push('APP_TIMEZONE: must be a valid IANA timezone');

  // CORS
  const corsOrigins = (source.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const origin of corsOrigins) {
    if (origin === '*') issues.push('CORS_ORIGINS: wildcard is not allowed; list explicit origins');
    else if (!isValidOrigin(origin)) {
      issues.push(`CORS_ORIGINS: invalid origin "${origin}" (use scheme://host[:port], no path or trailing slash)`);
    }
  }

  // Database
  const database = {
    host: read('DATABASE_HOST') ?? '127.0.0.1',
    port: readInt('DATABASE_PORT', 3306, 1, 65535),
    name: read('DATABASE_NAME') ?? '',
    user: read('DATABASE_USER') ?? '',
    password: source.DATABASE_PASSWORD ?? '',
    ssl: { enabled: false, caPath: undefined as string | undefined },
    connectTimeoutMs: readInt('DATABASE_CONNECT_TIMEOUT_MS', DEFAULT_DATABASE_CONNECT_TIMEOUT_MS, 1000, 120_000),
  };
  const rawDatabaseSsl = read('DATABASE_SSL');
  if (rawDatabaseSsl !== undefined) {
    if (rawDatabaseSsl === 'true') database.ssl.enabled = true;
    else if (rawDatabaseSsl !== 'false') issues.push('DATABASE_SSL: must be "true" or "false"');
  }
  // The file itself is checked where it is loaded (Module 02); this only validates the shape of the value.
  const rawDatabaseSslCa = read('DATABASE_SSL_CA');
  if (rawDatabaseSslCa !== undefined) {
    if (rawDatabaseSslCa.length > MAX_DATABASE_SSL_CA_PATH_LENGTH || rawDatabaseSslCa.includes('\0')) {
      issues.push('DATABASE_SSL_CA: must be a file path');
    } else database.ssl.caPath = rawDatabaseSslCa;
  }

  // JWT
  const jwt = {
    accessSecret: read('JWT_ACCESS_SECRET') ?? '',
    refreshSecret: read('JWT_REFRESH_SECRET') ?? '',
  };

  // HTTP (reverse proxy)
  const trustedProxies = (source.TRUSTED_PROXIES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const entry of trustedProxies) {
    if (!isValidTrustedProxy(entry)) {
      issues.push(`TRUSTED_PROXIES: invalid entry "${entry}" (use an IP, a CIDR range, or loopback/linklocal/uniquelocal)`);
    }
  }
  const http = { trustedProxies };

  // OTP
  const rawOtpSender = read('OTP_SENDER') ?? 'disabled';
  let otpSender: OtpSenderKind = 'disabled';
  if ((OTP_SENDERS as readonly string[]).includes(rawOtpSender)) otpSender = rawOtpSender as OtpSenderKind;
  else issues.push(`OTP_SENDER: must be one of ${OTP_SENDERS.join(', ')}`);
  if (isProduction && otpSender === 'dev-file') issues.push('OTP_SENDER: "dev-file" is for development only and is not allowed in production');
  const otp = { hmacSecret: read('OTP_HMAC_SECRET') ?? '', sender: otpSender };

  // Web Push (Module 31): all three VAPID settings together, or none (push disabled; in-app notifications are unaffected).
  const vapidPublicKey = read('VAPID_PUBLIC_KEY') ?? '';
  const vapidPrivateKey = read('VAPID_PRIVATE_KEY') ?? '';
  const vapidSubject = read('VAPID_SUBJECT') ?? '';
  const vapidGiven = [vapidPublicKey, vapidPrivateKey, vapidSubject].filter(Boolean).length;
  if (vapidGiven > 0 && vapidGiven < 3) issues.push('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT: set all three, or none (push stays disabled)');
  if (vapidGiven === 3) {
    if (!/^[A-Za-z0-9_-]{80,100}$/.test(vapidPublicKey)) issues.push('VAPID_PUBLIC_KEY: must be a base64url VAPID public key');
    if (!/^[A-Za-z0-9_-]{40,50}$/.test(vapidPrivateKey)) issues.push('VAPID_PRIVATE_KEY: must be a base64url VAPID private key');
    if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/.test(vapidSubject)) issues.push('VAPID_SUBJECT: must be a mailto: address or an https: URL');
  }
  const push = { enabled: vapidGiven === 3, vapidPublicKey, vapidPrivateKey, vapidSubject };

  // API documentation (Swagger UI + raw OpenAPI document): on outside production, off in production unless explicitly enabled.
  const rawApiDocs = read('API_DOCS_ENABLED');
  let apiDocsEnabled = !isProduction;
  if (rawApiDocs !== undefined) {
    if (rawApiDocs === 'true') apiDocsEnabled = true;
    else if (rawApiDocs === 'false') apiDocsEnabled = false;
    else issues.push('API_DOCS_ENABLED: must be \"true\" or \"false\"');
  }
  const apiDocs = { enabled: apiDocsEnabled };

  // Real-time notifications (Module 31, Socket.IO): on by default, portable settings only.
  const rawRealtime = read('SOCKET_IO_ENABLED');
  let realtimeEnabled = true;
  if (rawRealtime !== undefined) {
    if (rawRealtime === 'true') realtimeEnabled = true;
    else if (rawRealtime === 'false') realtimeEnabled = false;
    else issues.push('SOCKET_IO_ENABLED: must be "true" or "false"');
  }
  const rawRealtimePath = read('SOCKET_IO_PATH') ?? '/socket.io';
  if (!/^\/[A-Za-z0-9._~\-/]*$/.test(rawRealtimePath) || rawRealtimePath.startsWith('/api')) {
    issues.push('SOCKET_IO_PATH: must be an absolute URL path such as /socket.io (and must not be under /api)');
  }
  const realtime = {
    enabled: realtimeEnabled,
    path: rawRealtimePath.length > 1 ? rawRealtimePath.replace(/\/+$/, '') : rawRealtimePath,
    pingIntervalMs: readInt('SOCKET_IO_PING_INTERVAL_MS', 25000, 1000, 300000),
    pingTimeoutMs: readInt('SOCKET_IO_PING_TIMEOUT_MS', 20000, 1000, 300000),
    maxConnectionsPerUser: readInt('SOCKET_IO_MAX_CONNECTIONS_PER_USER', 20, 1, 200),
  };

  // Redis
  const redis = { host: read('REDIS_HOST') ?? '127.0.0.1', port: readInt('REDIS_PORT', 6379, 1, 65535) };

  // Files
  const files = {
    storagePath: read('FILE_STORAGE_PATH') ?? './storage',
    maxFileSize: readInt('MAX_FILE_SIZE', DEFAULT_MAX_FILE_SIZE, 1, Number.MAX_SAFE_INTEGER),
  };

  // QSMS Intelligence Phase 2: the self-hosted AI runtime (Ollama). Off by default.
  const rawAi = read('QSMS_AI_ENABLED');
  let aiEnabled = false;
  if (rawAi !== undefined) {
    if (rawAi === 'true') aiEnabled = true;
    else if (rawAi !== 'false') issues.push('QSMS_AI_ENABLED: must be "true" or "false"');
  }
  const rawPhrasing = read('QSMS_AI_PHRASING');
  let aiPhrasing = true;
  if (rawPhrasing !== undefined) {
    if (rawPhrasing === 'false') aiPhrasing = false;
    else if (rawPhrasing !== 'true') issues.push('QSMS_AI_PHRASING: must be "true" or "false"');
  }
  const ai = {
    enabled: aiEnabled,
    baseUrl: (read('QSMS_AI_BASE_URL') ?? '').replace(/\/+$/, ''),
    token: read('QSMS_AI_TOKEN') ?? '',
    model: read('QSMS_AI_MODEL') ?? '',
    timeoutMs: readInt('QSMS_AI_TIMEOUT_MS', 120_000, 1000, 600_000),
    maxConcurrency: readInt('QSMS_AI_MAX_CONCURRENCY', 1, 1, 16),
    maxQueue: readInt('QSMS_AI_MAX_QUEUE', 4, 0, 100),
    dailyMessagesPerUser: readInt('QSMS_AI_DAILY_MESSAGES_PER_USER', 30, 1, 10_000),
    phrasing: aiPhrasing,
    conversationRetentionDays: readInt('QSMS_AI_CONVERSATION_RETENTION_DAYS', 90, 1, 3650),
  };
  if (ai.enabled) {
    if (!ai.model) issues.push('QSMS_AI_MODEL: required when QSMS_AI_ENABLED=true');
    let url: URL | undefined;
    try {
      url = ai.baseUrl ? new URL(ai.baseUrl) : undefined;
    } catch {
      url = undefined;
    }
    if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) issues.push('QSMS_AI_BASE_URL: required when QSMS_AI_ENABLED=true (an http(s) URL)');
    else if (isProduction && url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) issues.push('QSMS_AI_BASE_URL: must use https in production (except localhost)');
    if (isProduction && ai.token.length < MIN_PRODUCTION_SECRET_LENGTH) issues.push(`QSMS_AI_TOKEN: must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production when the AI is enabled`);
  }

  const port = readInt('PORT', 3000, 1, 65535);

  if (isProduction) {
    for (const [name, value] of [
      ['DATABASE_NAME', database.name],
      ['DATABASE_USER', database.user],
      ['DATABASE_PASSWORD', database.password],
    ] as const) {
      if (!value) issues.push(`${name}: required in production`);
    }
    for (const [name, value] of [
      ['JWT_ACCESS_SECRET', jwt.accessSecret],
      ['JWT_REFRESH_SECRET', jwt.refreshSecret],
    ] as const) {
      if (!value) issues.push(`${name}: required in production`);
      else if (value.length < MIN_PRODUCTION_SECRET_LENGTH) {
        issues.push(`${name}: must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production`);
      }
    }
    if (jwt.accessSecret && jwt.accessSecret === jwt.refreshSecret) {
      issues.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET: must be different');
    }
    if (!otp.hmacSecret) issues.push('OTP_HMAC_SECRET: required in production');
    else if (otp.hmacSecret.length < MIN_PRODUCTION_SECRET_LENGTH) {
      issues.push(`OTP_HMAC_SECRET: must be at least ${MIN_PRODUCTION_SECRET_LENGTH} characters in production`);
    }
    if (otp.hmacSecret && (otp.hmacSecret === jwt.accessSecret || otp.hmacSecret === jwt.refreshSecret)) {
      issues.push('OTP_HMAC_SECRET: must be different from the JWT secrets');
    }
  }

  if (issues.length > 0) throw new ConfigurationError(issues);

  return deepFreeze({
    nodeEnv,
    port,
    corsOrigins,
    timezone,
    defaultLocale,
    logLevel,
    database,
    jwt,
    http,
    otp,
    apiDocs,
    push,
    realtime,
    redis,
    files,
    ai,
  });
}

import type { Locale } from '../../domain/value-objects/locale';
import type { LogLevel } from '../../domain/value-objects/log-level';

export type NodeEnvironment = 'development' | 'test' | 'production';
export type OtpSenderKind = 'disabled' | 'dev-file';

/** Typed, validated, immutable application configuration. */
export interface AppConfig {
  readonly nodeEnv: NodeEnvironment;
  readonly port: number;
  readonly corsOrigins: readonly string[];
  /** Business/display timezone (IANA name). Database timestamps stay UTC. */
  readonly timezone: string;
  readonly defaultLocale: Locale;
  /** Minimum level written to logs. Defaults to "silent" in test, "info" otherwise. */
  readonly logLevel: LogLevel;
  readonly database: {
    readonly host: string;
    readonly port: number;
    readonly name: string;
    readonly user: string;
    readonly password: string;
    /**
     * TLS to the database. `enabled` comes from `DATABASE_SSL` (default false: plain connection, the local XAMPP/MariaDB setup).
     * When enabled the server certificate AND hostname are always verified; there is deliberately no setting to turn that off.
     * `caPath` (`DATABASE_SSL_CA`) is an optional PEM file for servers whose certificate is not already trusted by Node.js.
     */
    readonly ssl: {
      readonly enabled: boolean;
      readonly caPath: string | undefined;
    };
    /** `DATABASE_CONNECT_TIMEOUT_MS` (default 10000, the mysql2 default): how long a new connection may take to be established. */
    readonly connectTimeoutMs: number;
  };
  readonly jwt: {
    readonly accessSecret: string;
    readonly refreshSecret: string;
  };
  readonly http: {
    /**
     * Proxies whose X-Forwarded-* headers are trusted (IP, CIDR, or loopback/linklocal/uniquelocal).
     * Empty (the default) means forwarding headers are NEVER trusted.
     */
    readonly trustedProxies: readonly string[];
  };
  readonly otp: {
    /** Dedicated secret for OTP / reset-token hashing (never reuse the JWT secrets). */
    readonly hmacSecret: string;
    /** How OTPs are delivered. `disabled` = no delivery; `dev-file` = development only. Real providers come later. */
    readonly sender: OtpSenderKind;
  };
  readonly apiDocs: {
    /**
     * Serves Swagger UI (`/api-docs`) and the raw OpenAPI document (`/api-docs.json`). Defaults to true outside production and
     * to false in production, unless `API_DOCS_ENABLED=true` is set explicitly.
     */
    readonly enabled: boolean;
  };
  readonly push: {
    /** Web Push (Module 31). True only when ALL three VAPID settings are present and valid; otherwise push is disabled (in-app notifications still work). */
    readonly enabled: boolean;
    /** VAPID public key (safe to give to browsers). Empty when push is disabled. */
    readonly vapidPublicKey: string;
    /** VAPID private key. A SECRET: never logged, returned or documented with a real value. Empty when push is disabled. */
    readonly vapidPrivateKey: string;
    /** `mailto:` address or `https:` URL identifying the sender to push services (it is an identifier, not email delivery). Empty when push is disabled. */
    readonly vapidSubject: string;
  };
  /** Real-time notifications over Socket.IO (Module 31). Nothing here is secret; the transport is portable (plain Node HTTP server, no hosting-specific service). */
  readonly realtime: {
    /** `SOCKET_IO_ENABLED` (default true). When false the server starts without Socket.IO and notifications use Web Push and the notification APIs only. */
    readonly enabled: boolean;
    /** `SOCKET_IO_PATH` (default `/socket.io`): the URL path of the Socket.IO endpoint (useful behind a reverse proxy). */
    readonly path: string;
    readonly pingIntervalMs: number;
    readonly pingTimeoutMs: number;
    /** `SOCKET_IO_MAX_CONNECTIONS_PER_USER`: above it the oldest connection of that account is closed. */
    readonly maxConnectionsPerUser: number;
  };
  readonly redis: {
    readonly host: string;
    readonly port: number;
  };
  readonly files: {
    readonly storagePath: string;
    readonly maxFileSize: number;
  };
}

/**
 * TLS and connect-timeout settings for sequelize-cli (database/config.cjs).
 *
 * The application builds the same options in TypeScript (src/modules/02-database + 01-configuration); this file exists because the
 * CLI runs outside the TypeScript build. tests/unit/database/database-ssl-parity.test.ts keeps the two in step: change one, change both.
 *
 * Rules (identical to the application):
 *  - DATABASE_SSL = "true" | "false" (default false). When false nothing TLS-related is added: the local XAMPP/MariaDB setup is unchanged.
 *  - When true the certificate and hostname are ALWAYS verified (rejectUnauthorized: true, verifyIdentity: true). There is no setting to turn this off.
 *  - DATABASE_SSL_CA (optional) is a PEM file for servers whose certificate Node.js does not already trust. Used only when SSL is true.
 *  - DATABASE_CONNECT_TIMEOUT_MS: 1000..120000, default 10000 (the mysql2 default).
 */
const fs = require('fs');
const path = require('path');

const DEFAULT_CONNECT_TIMEOUT_MS = 10000;
const MAX_CA_FILE_BYTES = 1024 * 1024;
const MAX_CA_PATH_LENGTH = 1024;
const PEM_CERTIFICATE_MARKER = '-----BEGIN CERTIFICATE-----';

const read = (env, name) => {
  const v = typeof env[name] === 'string' ? env[name].trim() : '';
  return v ? v : undefined;
};

/** Reads and validates the CA file. Messages name the path only, never the contents. */
function loadCa(caPath) {
  const absolute = path.resolve(caPath);
  const fail = (reason) => {
    throw new Error(`DATABASE_SSL_CA: ${reason} (${absolute})`);
  };
  let stats;
  try {
    stats = fs.statSync(absolute);
  } catch {
    return fail('the file does not exist or cannot be accessed');
  }
  if (!stats.isFile()) return fail('the path is not a file');
  if (stats.size === 0) return fail('the file is empty');
  if (stats.size > MAX_CA_FILE_BYTES) return fail(`the file is larger than ${MAX_CA_FILE_BYTES} bytes`);
  let pem;
  try {
    pem = fs.readFileSync(absolute, 'utf8');
  } catch {
    return fail('the file cannot be read');
  }
  if (!pem.includes(PEM_CERTIFICATE_MARKER)) return fail('the file does not contain a PEM certificate');
  return pem;
}

/** The `dialectOptions` of the connection for the given environment variables. Throws a clear Error on an invalid value. */
function buildDatabaseDialectOptions(env) {
  const rawSsl = read(env, 'DATABASE_SSL');
  let sslEnabled = false;
  if (rawSsl !== undefined) {
    if (rawSsl === 'true') sslEnabled = true;
    else if (rawSsl !== 'false') throw new Error('DATABASE_SSL: must be "true" or "false"');
  }

  const rawTimeout = read(env, 'DATABASE_CONNECT_TIMEOUT_MS');
  let connectTimeout = DEFAULT_CONNECT_TIMEOUT_MS;
  if (rawTimeout !== undefined) {
    if (!/^\d+$/.test(rawTimeout)) throw new Error('DATABASE_CONNECT_TIMEOUT_MS: must be an integer');
    connectTimeout = Number(rawTimeout);
    if (connectTimeout < 1000 || connectTimeout > 120000) {
      throw new Error('DATABASE_CONNECT_TIMEOUT_MS: must be between 1000 and 120000');
    }
  }

  const rawCa = read(env, 'DATABASE_SSL_CA');
  if (rawCa !== undefined && (rawCa.length > MAX_CA_PATH_LENGTH || rawCa.includes('\0'))) {
    throw new Error('DATABASE_SSL_CA: must be a file path');
  }

  // No `charset` here: the CLI connection keeps its existing charset behaviour (only TLS and the timeout are shared with the application).
  // The default is not passed at all, so with DATABASE_SSL=false and no timeout set the CLI config is exactly what it always was.
  const dialectOptions = connectTimeout === DEFAULT_CONNECT_TIMEOUT_MS ? {} : { connectTimeout };
  if (sslEnabled) {
    // verifyIdentity: mysql2 (3.2x) only checks the server hostname against the certificate when this is true.
    dialectOptions.ssl = { rejectUnauthorized: true, verifyIdentity: true };
    if (rawCa !== undefined) dialectOptions.ssl.ca = loadCa(rawCa);
  }
  return dialectOptions;
}

module.exports = { buildDatabaseDialectOptions, DEFAULT_CONNECT_TIMEOUT_MS };

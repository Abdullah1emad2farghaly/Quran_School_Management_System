import { describe, expect, it } from 'vitest';
import { loadConfig, redactConfig } from '../../../src/modules/01-configuration/public';

/** 0.97.0: the self-hosted AI runtime settings (QSMS Intelligence Phase 2). */
describe('AI runtime configuration', () => {
  it('is off by default with the owner-approved defaults', () => {
    const c = loadConfig({});
    expect(c.ai).toEqual({ enabled: false, baseUrl: '', token: '', model: '', timeoutMs: 120000, maxConcurrency: 1, maxQueue: 4, dailyMessagesPerUser: 30, phrasing: true, conversationRetentionDays: 90 });
  });

  it('requires a model and an http(s) URL when enabled, https and a long token in production', () => {
    expect(() => loadConfig({ QSMS_AI_ENABLED: 'true' })).toThrow(/QSMS_AI_MODEL[\s\S]*QSMS_AI_BASE_URL/);
    expect(loadConfig({ QSMS_AI_ENABLED: 'true', QSMS_AI_MODEL: 'qwen3:4b', QSMS_AI_BASE_URL: 'http://127.0.0.1:11434/' }).ai).toMatchObject({ enabled: true, baseUrl: 'http://127.0.0.1:11434', model: 'qwen3:4b' });
    const prod = { NODE_ENV: 'production', DATABASE_NAME: 'd', DATABASE_USER: 'u', DATABASE_PASSWORD: 'p', JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40), OTP_HMAC_SECRET: 'c'.repeat(40) };
    expect(() => loadConfig({ ...prod, QSMS_AI_ENABLED: 'true', QSMS_AI_MODEL: 'm', QSMS_AI_BASE_URL: 'http://ai.example.org', QSMS_AI_TOKEN: 'x'.repeat(40) })).toThrow(/https/);
    expect(() => loadConfig({ ...prod, QSMS_AI_ENABLED: 'true', QSMS_AI_MODEL: 'm', QSMS_AI_BASE_URL: 'https://ai.example.org', QSMS_AI_TOKEN: 'short' })).toThrow(/QSMS_AI_TOKEN/);
    expect(loadConfig({ ...prod, QSMS_AI_ENABLED: 'true', QSMS_AI_MODEL: 'm', QSMS_AI_BASE_URL: 'https://ai.example.org', QSMS_AI_TOKEN: 'x'.repeat(40) }).ai.enabled).toBe(true);
    expect(() => loadConfig({ QSMS_AI_ENABLED: 'yes' })).toThrow(/QSMS_AI_ENABLED/);
    expect(() => loadConfig({ QSMS_AI_DAILY_MESSAGES_PER_USER: '0' })).toThrow(/QSMS_AI_DAILY_MESSAGES_PER_USER/);
  });

  it('never shows the token in the redacted view', () => {
    const c = loadConfig({ QSMS_AI_ENABLED: 'true', QSMS_AI_MODEL: 'm', QSMS_AI_BASE_URL: 'http://localhost:11434', QSMS_AI_TOKEN: 'super-secret-token' });
    expect(JSON.stringify(redactConfig(c))).not.toContain('super-secret-token');
    expect(redactConfig(c).ai.token).toBe('[REDACTED]');
  });
});

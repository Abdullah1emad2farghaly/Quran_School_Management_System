import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { comparisonWindowOf, monthlyWindows } from '../../../src/modules/43-intelligence/domain/services/period-windows';

const ROOT = path.resolve(__dirname, '../../../src/modules/43-intelligence');
const MODULES = path.resolve(__dirname, '../../../src/modules');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? walk(path.join(dir, f)) : f.endsWith('.ts') ? [path.join(dir, f)] : []));

describe('Module 43 boundaries', () => {
  it('reads other modules only through their public contracts', () => {
    for (const file of walk(ROOT)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/from '(\.\.\/)+(\d\d-[\w-]+)\/([\w-]+)/g)) {
        if (m[2] !== '43-intelligence') expect(m[3], `${path.relative(ROOT, file)}: ${m[0]}`).toBe('public');
      }
    }
  });

  it('owns only its own tables: its SQL touches no other module\'s table', () => {
    for (const file of walk(ROOT)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\b(?:FROM|INTO|(?<!KEY )UPDATE|JOIN|DELETE FROM)\s+([a-z_]+)/g)) expect(m[1]!.startsWith('intelligence_'), `${path.relative(ROOT, file)}: ${m[0]}`).toBe(true);
    }
  });

  it('no business module depends on Module 43; only the Ollama adapter talks to the network, and no paid AI provider is referenced (0.97.0)', () => {
    for (const dir of readdirSync(MODULES).filter((d) => d !== '43-intelligence')) {
      for (const file of walk(path.join(MODULES, dir))) expect(readFileSync(file, 'utf8').includes('43-intelligence'), file).toBe(false);
    }
    for (const file of walk(ROOT)) {
      const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      expect(/openai|anthropic|gemini|generativelanguage|api\.mistral|cohere\.ai/i.test(code), rel).toBe(false);
      if (rel !== 'infrastructure/ai/ollama-runtime.ts') expect(/\bfetch\b|node:http|https?:\/\//.test(code.replace(/'[^']*example[^']*'/g, '')), rel).toBe(false);
    }
    // the application layer (conversation service) never imports an adapter: it only knows the AiRuntime port
    for (const file of walk(path.join(ROOT, 'application'))) expect(readFileSync(file, 'utf8').includes('/infrastructure/'), file).toBe(false);
  });
});

describe('Module 43 calendar windows', () => {
  it('compares monthly periods with the same days of the previous month, cut at its end', () => {
    expect(comparisonWindowOf({ startDate: '2026-12-01', endDate: '2026-12-23' })).toEqual({ startDate: '2026-11-01', endDate: '2026-11-23' });
    expect(comparisonWindowOf({ startDate: '2026-11-01', endDate: '2026-11-30' })).toEqual({ startDate: '2026-10-01', endDate: '2026-10-30' });
    expect(comparisonWindowOf({ startDate: '2027-03-01', endDate: '2027-03-31' })).toEqual({ startDate: '2027-02-01', endDate: '2027-02-28' });
    expect(comparisonWindowOf({ startDate: '2027-01-01', endDate: '2027-01-15' })).toEqual({ startDate: '2026-12-01', endDate: '2026-12-15' });
  });

  it('compares other dated periods with the window of the same length just before', () => {
    expect(comparisonWindowOf({ startDate: '2026-11-10', endDate: '2026-11-19' })).toEqual({ startDate: '2026-10-31', endDate: '2026-11-09' });
    expect(comparisonWindowOf({ startDate: '2026-10-01', endDate: '2026-11-30' })).toEqual({ startDate: '2026-08-01', endDate: '2026-09-30' });
    expect(comparisonWindowOf({ startDate: null, endDate: null })).toBeNull();
  });

  it('lists the months of a trend, oldest first, the current one partial', () => {
    expect(monthlyWindows('2027-01-23', 3)).toEqual([
      { month: '2026-11', startDate: '2026-11-01', endDate: '2026-11-30', partial: false },
      { month: '2026-12', startDate: '2026-12-01', endDate: '2026-12-31', partial: false },
      { month: '2027-01', startDate: '2027-01-01', endDate: '2027-01-23', partial: true },
    ]);
    expect(monthlyWindows('2026-12-31', 1)).toEqual([{ month: '2026-12', startDate: '2026-12-01', endDate: '2026-12-31', partial: false }]);
  });
});

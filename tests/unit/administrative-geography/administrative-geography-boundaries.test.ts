import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../../src');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : full.endsWith('.ts') ? [full] : [];
  });
const rel = (f: string) => relative(SRC, f).split('\\').join('/');
const MODULE = join(SRC, 'modules/41-administrative-geography');
const COUNTRY_WORDS = /Egypt|مصر|Minya|المنيا|Samalut|سمالوط|markaz|مركز/i;

describe('Module 41 boundaries and country-agnosticism', () => {
  it('no backend logic names a country, governorate or division type: only the seed modules and the documentation examples do', () => {
    const offenders = files(MODULE)
      .filter((f) => !rel(f).includes('/domain/reference/seeds/') && !f.endsWith('.openapi.ts') && !rel(f).endsWith('/public/index.ts')) // the public barrel only re-exports the seed modules by name
      .filter((f) => COUNTRY_WORDS.test(readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it('Schools code that uses units names no country or type either', () => {
    for (const f of ['modules/16-schools/application/services/school-service.ts', 'modules/16-schools/application/ports/administrative-unit-port.ts', 'modules/16-schools/presentation/http/school-handlers.ts']) {
      expect([f, COUNTRY_WORDS.test(readFileSync(join(SRC, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))]).toEqual([f, false]);
    }
  });

  it('Module 41 reads no table or code of Module 14 or 15, and Modules 14 and 15 know nothing about Module 41', () => {
    const imports41 = files(MODULE).filter((f) => /from '\.\.\/.*(14-geography|15-unified-address)/.test(readFileSync(f, 'utf8')));
    expect(imports41.map(rel)).toEqual([]);
    for (const m of ['14-geography', '15-unified-address']) {
      const offenders = files(join(SRC, 'modules', m)).filter((f) => /administrative[-_]/i.test(readFileSync(f, 'utf8')));
      expect(offenders.map(rel)).toEqual([]);
    }
  });

  it('Module 16 imports nothing from Module 41 (the port is wired in the composition root)', () => {
    const offenders = files(join(SRC, 'modules/16-schools')).filter((f) => /41-administrative-geography/.test(readFileSync(f, 'utf8')));
    expect(offenders.map(rel)).toEqual([]);
  });
});

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SessionRecitationService } from '../../../src/modules/42-session-recitation/public';

/**
 * Module 42 (0.85.0, owner decision of 2026-12-14): ONE endpoint for memorization and revision. It adds no rule: it hands each part UNCHANGED to Modules 27 and 28,
 * inside ONE Unit of Work run (their own runs nest into it), so a refusal of any part leaves nothing saved.
 */
function world(options: { failRevision?: boolean } = {}) {
  const calls: string[] = [];
  let depth = 0;
  let maxDepth = 0;
  const committed: string[] = [];
  /** A Unit of Work that nests like the Sequelize one: inner runs join the outer one; only the outermost commits (or rolls back). */
  const unitOfWork = {
    async run<T>(work: (tx: unknown) => Promise<T>): Promise<T> {
      depth += 1;
      maxDepth = Math.max(maxDepth, depth);
      const outer = depth === 1;
      try {
        const result = await work({});
        if (outer) committed.push(...calls.filter((c) => !committed.includes(c)));
        return result;
      } catch (e) {
        if (outer) calls.length = 0; // rolled back
        throw e;
      } finally {
        depth -= 1;
      }
    },
  };
  const memorization = {
    getSessionMemorization: async (sessionId: string) => ({ sessionId, scheduled: [], defined: [], records: [] }),
    defineAssignment: async (sessionId: string, userId: string, input: { studentId?: unknown; range: unknown }) =>
      unitOfWork.run(async () => {
        calls.push(`m-assign:${String(input.studentId ?? 'group')}`);
        return { id: `ma-${calls.length}`, sessionId, userId } as never;
      }),
    recordMemorization: async (sessionId: string, _userId: string, input: { gps: unknown; records: unknown }) =>
      unitOfWork.run(async () => {
        calls.push(`m-record:${(input.records as unknown[]).length}:${JSON.stringify(input.gps)}`);
        return { sessionId, results: [] } as never;
      }),
    findGroupIdOfSession: async () => 'group-1',
  };
  const revision = {
    getSessionRevision: async (sessionId: string) => ({ sessionId, scheduled: [], defined: [], records: [], syllabi: [], repeats: [] }),
    defineAssignment: async (_sessionId: string, _userId: string, input: { studentId?: unknown; range: unknown }) =>
      unitOfWork.run(async () => {
        if (options.failRevision) throw new Error('REVISION_ASSIGNMENT_ALREADY_DEFINED');
        calls.push(`r-assign:${String(input.studentId ?? 'group')}`);
        return { id: 'ra' } as never;
      }),
    recordRevision: async (sessionId: string, _userId: string, input: { gps: unknown; records: unknown }) =>
      unitOfWork.run(async () => {
        if (options.failRevision) throw new Error('REVISION_STUDENT_NOT_IN_GROUP');
        calls.push(`r-record:${(input.records as unknown[]).length}`);
        return { sessionId, results: [] } as never;
      }),
  };
  const service = new SessionRecitationService({ memorization: memorization as never, revision: revision as never, unitOfWork: unitOfWork as never });
  return { service, calls, committed, maxDepth: () => maxDepth };
}

describe('Session Recitation (Module 42)', () => {
  it('records both parts with the same GPS reading, each through its own module, inside ONE transaction', async () => {
    const w = world();
    const gps = { latitude: 1, longitude: 2, accuracyMeters: 3 };
    const out = await w.service.recordSession('s', 'u', { gps, memorization: [{ studentId: 'a', range: {} }], revision: [{ studentId: 'a', range: {} }, { studentId: 'b', range: {} }] });
    expect(w.calls).toEqual([`m-record:1:${JSON.stringify(gps)}`, 'r-record:2']);
    expect(w.maxDepth()).toBe(2); // the modules' own runs nested inside the outer one
    expect(out).toMatchObject({ sessionId: 's', memorization: { results: [] }, revision: { results: [] } });
  });

  it('a refused part rolls back the other (everything or nothing) and surfaces the owning module\'s error unchanged', async () => {
    const w = world({ failRevision: true });
    await expect(w.service.recordSession('s', 'u', { gps: {}, memorization: [{ studentId: 'a', range: {} }], revision: [{ studentId: 'x', range: {} }] })).rejects.toThrow('REVISION_STUDENT_NOT_IN_GROUP');
    expect(w.committed).toEqual([]);
    await expect(w.service.defineAssignments('s', 'u', { memorization: [{ range: {} }], revision: [{ range: {} }] })).rejects.toThrow('REVISION_ASSIGNMENT_ALREADY_DEFINED');
    expect(w.committed).toEqual([]);
  });

  it('a part that is absent or empty is skipped (null / empty list in the answer); nothing at all is refused', async () => {
    const w = world();
    const revisionOnly = await w.service.recordSession('s', 'u', { gps: {}, memorization: [], revision: [{ studentId: 'a', range: {} }] });
    expect(revisionOnly.memorization).toBeNull();
    expect(w.calls).toEqual(['r-record:1']);
    const refusal = (fn: () => unknown): unknown => {
      try {
        fn();
      } catch (e) {
        return e;
      }
      return undefined;
    };
    for (const input of [{ gps: {} }, { gps: {}, memorization: [], revision: null }]) {
      expect(refusal(() => w.service.recordSession('s', 'u', input))).toMatchObject({ code: 'RECITATION_NOTHING_TO_SAVE', kind: 'VALIDATION' });
    }
    expect(refusal(() => w.service.defineAssignments('s', 'u', {}))).toMatchObject({ code: 'RECITATION_NOTHING_TO_SAVE' });
  });

  it('defines several assignments of each kind in the order sent, passing each item unchanged', async () => {
    const w = world();
    const out = await w.service.defineAssignments('s', 'u', { memorization: [{ studentId: 'a', range: {} }, { studentId: 'b', range: {} }], revision: [{ range: {} }] });
    expect(w.calls).toEqual(['m-assign:a', 'm-assign:b', 'r-assign:group']);
    expect(out.memorization).toHaveLength(2);
    expect(out.revision).toHaveLength(1);
  });

  it('reads both parts', async () => {
    const view = await world().service.getSession('s', 'u');
    expect(view).toMatchObject({ sessionId: 's', memorization: { sessionId: 's' }, revision: { sessionId: 's' } });
  });
});

describe('Module 42 boundaries', () => {
  const ROOT = path.resolve(__dirname, '../../../src/modules/42-session-recitation');
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? files(p) : [p]; });

  it('imports other modules ONLY through their public contracts, and owns no table, repository or SQL', () => {
    for (const file of files(ROOT)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/from '\.\.\/(?:\.\.\/)+(\d\d-[a-z-]+)\/([^']+)'/g)) {
        if (m[1] !== '42-session-recitation') expect(m[2], `${file}: ${m[0]}`).toBe('public');
      }
      expect(text, file).not.toMatch(/\bSELECT\b|\bINSERT INTO\b|\bUPDATE \w+ SET\b|sequelize/i);
    }
  });

  it('the former separate session endpoints are gone from Modules 27 and 28', () => {
    for (const routes of ['27-memorization/presentation/http/memorization-routes.ts', '28-revision/presentation/http/revision-routes.ts']) {
      const text = readFileSync(path.resolve(__dirname, '../../../src/modules', routes), 'utf8');
      expect(text).not.toMatch(/router\.(get|post)\('\/sessions\/:id/);
    }
  });
});

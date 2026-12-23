import { createHash } from 'node:crypto';
import type { EntityType } from '../value-objects/intelligence-metrics';
import type { AiToolName } from './ai-intent';

/**
 * The memory of ONE conversation (stored with it, never shared): the entities shown in earlier answers under short ALIASES, and the last executed request. It holds ids and
 * one-way name KEYS (hashes of the normalized name), never a name, a score or any other student data: a name the user types can be matched without storing names.
 * It is NEVER an authorization: every id taken from it is checked again by Module 43 (Module 37 scope) on every call.
 */
export interface ContextEntity {
  readonly alias: string;
  readonly type: EntityType;
  readonly id: string;
  readonly nameKeys: readonly string[];
  /** Its row in the LAST answer (1 = first), for "the first five"; null when it was not in the last answer. */
  readonly position: number | null;
}

export interface ExecutedCall {
  readonly tool: AiToolName;
  /** The arguments as EXECUTED (ids, not aliases), for the next turn's context and for recomputing the answer. */
  readonly args: Readonly<Record<string, unknown>>;
}

export interface ConversationContext {
  readonly version: 1;
  readonly entities: readonly ContextEntity[];
  readonly counters: Readonly<Record<string, number>>;
  readonly lastCall: ExecutedCall | null;
}

export const MAX_CONTEXT_ENTITIES = 300;
export const emptyContext = (): ConversationContext => ({ version: 1, entities: [], counters: {}, lastCall: null });
const PREFIX: Readonly<Record<EntityType, string>> = { SCHOOL: 'S', GROUP: 'G', STUDENT: 'ST', TEACHER: 'T' };
export const ALIAS_PATTERN = /^(ST|S|G|T)(\d{1,4})$/i;

/** Arabic-aware normalization: no diacritics or tatweel, أ/إ/آ → ا, ة → ه, ى → ي, lower case, single spaces, no punctuation. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const GENERIC = new Set(['مدرسه', 'حلقه', 'الحلقه', 'المدرسه', 'الطالب', 'طالب', 'المعلم', 'معلم', 'الشيخ', 'school', 'group', 'student', 'teacher', 'the']);
/** The name and the name without generic words ("مدرسة النور" → "النور"), each also without a leading "ال". */
export function nameVariants(name: string): string[] {
  const n = normalizeName(name);
  const core = n.split(' ').filter((w) => !GENERIC.has(w)).join(' ');
  const out = new Set<string>();
  for (const v of [n, core]) {
    if (!v) continue;
    out.add(v);
    out.add(v.replace(/(^|\s)ال/g, '$1'));
  }
  return [...out];
}

const keyOf = (variant: string): string => createHash('sha256').update(`qsms-intelligence:${variant}`).digest('hex').slice(0, 24);
export const nameKeysOf = (name: string | null): string[] => (name ? nameVariants(name).map(keyOf) : []);

/**
 * Registers the entities of a new answer (in their order: the first row gets position 1) and clears the positions of the others. Reuses an entity's alias when it was seen
 * before. Keeps at most MAX_CONTEXT_ENTITIES (the oldest are dropped).
 */
export function rememberEntities(ctx: ConversationContext, shown: ReadonlyArray<{ type: EntityType; id: string; name: string | null }>, lastCall: ExecutedCall | null): ConversationContext {
  const counters = { ...ctx.counters };
  const byKey = new Map(ctx.entities.map((e) => [`${e.type}:${e.id}`, { ...e, position: null as number | null }]));
  shown.forEach((s, i) => {
    const key = `${s.type}:${s.id}`;
    const existing = byKey.get(key);
    if (existing) {
      byKey.delete(key);
      byKey.set(key, { ...existing, nameKeys: existing.nameKeys.length > 0 ? existing.nameKeys : nameKeysOf(s.name), position: i + 1 });
      return;
    }
    const prefix = PREFIX[s.type];
    counters[prefix] = (counters[prefix] ?? 0) + 1;
    byKey.set(key, { alias: `${prefix}${counters[prefix]}`, type: s.type, id: s.id, nameKeys: nameKeysOf(s.name), position: i + 1 });
  });
  const entities = [...byKey.values()].slice(-MAX_CONTEXT_ENTITIES);
  return { version: 1, entities, counters, lastCall };
}

export type Resolution = { readonly kind: 'FOUND'; readonly entity: ContextEntity } | { readonly kind: 'AMBIGUOUS' } | { readonly kind: 'NOT_FOUND' };

/** An alias (exact) or a typed name (normalized key match) among the entities of the conversation, optionally of one type. */
export function resolveInContext(ctx: ConversationContext, reference: string, type?: EntityType): Resolution {
  const pool = ctx.entities.filter((e) => type === undefined || e.type === type);
  const alias = ALIAS_PATTERN.exec(reference.trim());
  if (alias) {
    const hit = pool.find((e) => e.alias.toUpperCase() === reference.trim().toUpperCase());
    return hit ? { kind: 'FOUND', entity: hit } : { kind: 'NOT_FOUND' };
  }
  const keys = new Set(nameKeysOf(reference));
  const hits = pool.filter((e) => e.nameKeys.some((k) => keys.has(k)));
  if (hits.length === 1) return { kind: 'FOUND', entity: hits[0]! };
  return hits.length > 1 ? { kind: 'AMBIGUOUS' } : { kind: 'NOT_FOUND' };
}

export function parseContext(json: string | null | undefined): ConversationContext {
  if (!json) return emptyContext();
  try {
    const v = JSON.parse(json) as ConversationContext;
    return v && v.version === 1 && Array.isArray(v.entities) ? v : emptyContext();
  } catch {
    return emptyContext();
  }
}

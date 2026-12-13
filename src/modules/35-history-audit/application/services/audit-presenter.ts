import type { AuditFieldDetail, AuditRecordDto } from '../dto/audit-dto';
import { AUDIT_EVENT_DESCRIPTIONS, AUDIT_GENERIC_DESCRIPTION } from '../../domain/value-objects/audit-descriptions';
import {
  AUDIT_ID_FIELD_TYPES, AUDIT_WORDS, auditActionLabel, auditFieldLabel, auditModuleLabel, auditValueLabel, type AuditLanguage,
} from '../../domain/value-objects/audit-labels';
import { auditEntityTypeName } from '../../domain/value-objects/audit-entity-types';

/**
 * 0.84.0 (owner decision of 2026-12-13): the readable side of an audit record, in ONE language (the request's): labels of the action, module and entity type, the fields of
 * `before` / `after` with their labels and readable values (the CURRENT names of the people, groups, schools... an id points to; fixed values translated), and one sentence.
 * Pure: the names come from the caller (one lookup per page). The raw `before` / `after` are never changed.
 */
export interface AuditEntityRef {
  readonly type: string;
  readonly id: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The entity type an id field points to; `subjectId` follows `subjectType` (STUDENT / TEACHER) of the same snapshot or of the other one. */
function idTypeOf(field: string, snapshot: Readonly<Record<string, unknown>>, other: Readonly<Record<string, unknown>> | null): string | null {
  if (field === 'subjectId') {
    const subjectType = snapshot.subjectType ?? other?.subjectType;
    return subjectType === 'STUDENT' ? 'Student' : subjectType === 'TEACHER' ? 'Teacher' : null;
  }
  return Object.prototype.hasOwnProperty.call(AUDIT_ID_FIELD_TYPES, field) ? AUDIT_ID_FIELD_TYPES[field]! : null;
}

/** Every entity an audit record's `before` / `after` points to (de-duplication is the caller's). */
export function referencedEntities(record: Pick<AuditRecordDto, 'before' | 'after'>): AuditEntityRef[] {
  const refs: AuditEntityRef[] = [];
  for (const [snapshot, other] of [[record.before, record.after], [record.after, record.before]] as const) {
    if (!snapshot) continue;
    for (const [field, value] of Object.entries(snapshot)) {
      const type = idTypeOf(field, snapshot, other);
      if (type) for (const id of Array.isArray(value) ? value : [value]) if (typeof id === 'string' && id !== '') refs.push({ type, id });
      if (field === 'approvedResults' && Array.isArray(value)) {
        for (const r of value) if (isRecord(r) && typeof r.studentId === 'string') refs.push({ type: 'Student', id: r.studentId });
      }
    }
  }
  return refs;
}

type NameOf = (type: string, id: string) => string | undefined;

function readable(field: string, value: unknown, type: string | null, nameOf: NameOf, language: AuditLanguage): string | null {
  if (value === null || value === undefined) return null;
  const separator = AUDIT_WORDS.listSeparator[language];
  const one = (v: unknown): string => {
    if (type && typeof v === 'string') return nameOf(type, v) ?? v; // a deleted or unnamed entity keeps its id
    const label = auditValueLabel(field, v, language);
    if (label !== null) return label;
    if (isRecord(v)) {
      if (field === 'approvedResults' && typeof v.studentId === 'string') return `${nameOf('Student', v.studentId) ?? v.studentId}: ${String(v.total ?? '')}`;
      return JSON.stringify(v);
    }
    return Array.isArray(v) ? JSON.stringify(v) : String(v);
  };
  return Array.isArray(value) ? value.map(one).join(separator) : one(value);
}

function detailsOf(snapshot: Readonly<Record<string, unknown>> | null, other: Readonly<Record<string, unknown>> | null, nameOf: NameOf, language: AuditLanguage): AuditFieldDetail[] | null {
  if (!snapshot) return null;
  return Object.entries(snapshot).map(([field, value]) => ({
    field,
    label: auditFieldLabel(field, language),
    value,
    displayValue: readable(field, value, idTypeOf(field, snapshot, other), nameOf, language),
  }));
}

function fill(template: string, values: (token: string) => string | null, unknown: string): string {
  return template.replace(/\{([A-Za-z.]+)\}/g, (_, token: string) => values(token) ?? unknown).replace(/\s{2,}/g, ' ').trim();
}

/** Adds the 0.84.0 readable fields to records that already carry their 0.72.0 / 0.74.0 names. */
export function presentAuditRecord(record: AuditRecordDto, nameOf: NameOf, language: AuditLanguage): AuditRecordDto {
  const beforeDetails = detailsOf(record.before, record.after, nameOf, language);
  const afterDetails = detailsOf(record.after, record.before, nameOf, language);
  const actionLabel = auditActionLabel(record.action, language);
  const moduleLabel = auditModuleLabel(record.module, language);
  const entityTypeLabel = auditEntityTypeName(record.entityType)?.[language] ?? null;
  const actor = record.actorName ?? (record.actorUserId !== null ? AUDIT_WORDS.someone[language] : AUDIT_WORDS.system[language]);
  const unknown = AUDIT_WORDS.unknown[language];
  const eventType = record.eventType;
  const specific = eventType !== null && Object.prototype.hasOwnProperty.call(AUDIT_EVENT_DESCRIPTIONS, eventType) ? AUDIT_EVENT_DESCRIPTIONS[eventType]! : null;
  const find = (details: AuditFieldDetail[] | null, field: string) => details?.find((d) => d.field === field)?.displayValue ?? null;
  const description = fill(
    (specific ?? AUDIT_GENERIC_DESCRIPTION)[language],
    (token) => {
      if (token === 'actor') return actor;
      if (token === 'action') return actionLabel;
      if (token === 'entityType') return entityTypeLabel ?? record.entityType;
      // The generic sentence already names the type, so an unnamed record adds nothing there.
      if (token === 'entity') return record.entityName ?? (specific ? null : '');
      if (token.startsWith('before.')) return find(beforeDetails, token.slice('before.'.length));
      return find(afterDetails, token);
    },
    unknown,
  );
  return { ...record, language, actionLabel, moduleLabel, entityTypeLabel, description, beforeDetails, afterDetails };
}

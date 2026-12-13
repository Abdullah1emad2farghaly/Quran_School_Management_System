import { auditEntityTypeName } from '../../domain/value-objects/audit-entity-types';
import type { AuditRecord } from '../../domain/entities/audit-record';
import type { AuditLanguage } from '../../domain/value-objects/audit-labels';

/** The caller of a read: the verified account and the role its session currently acts as. */
export interface AuditViewer {
  readonly userId: string;
  readonly activeRole: string | null;
  /**
   * The session's ACTIVE ENTITY (0.72.0): the organization of an ORGANIZATION_MANAGER, the school of a SCHOOL_MANAGER. Those two roles see ONLY the records of that entity, and
   * only while the account still administers / manages it; a missing (`undefined`), `null` or empty entity, or one the account does not hold, shows nothing.
   */
  readonly activeEntityId?: string | null;
  /** 0.84.0: the language of the readable fields (the request's `Accept-Language`, resolved like the error messages). Default Arabic. */
  readonly language?: AuditLanguage;
}

/** 0.84.0: one key of `before` / `after`, readable. */
export interface AuditFieldDetail {
  /** The stable key, exactly as in `before` / `after`. */
  readonly field: string;
  /** The key's label in the response language (the key itself for a key this version does not know). */
  readonly label: string;
  /** The recorded value, unchanged. */
  readonly value: unknown;
  /**
   * The value to show, in the response language: for an id, the CURRENT name of what it points to (person, group, school, organization, country; the id itself when the name
   * cannot be read); for a fixed value (status, role, day, changed field, reason code, yes/no) its label; a list joined; null only when the value is null.
   */
  readonly displayValue: string | null;
}

export interface AuditRecordDto {
  readonly id: string;
  /** 0.84.0: the audited event's type, a stable machine value (for example `StudentStatusChanged`); null for a record written before 0.84.0. */
  readonly eventType: string | null;
  readonly actorUserId: string | null;
  /** The actor's CURRENT name (Module 08), 0.72.0: null for a system event, an account without a name, an account that no longer exists, or when no name lookup is wired. Never invented. */
  readonly actorName: string | null;
  readonly action: string;
  readonly module: string;
  /** The stable machine value (the audited event's aggregate type); never translated. */
  readonly entityType: string;
  /** 0.74.0: Arabic and English labels of `entityType`; null only for a type this version does not know. */
  readonly entityTypeName: { readonly ar: string; readonly en: string } | null;
  readonly entityId: string;
  /** 0.74.0: the target entity's CURRENT name (organization, school, student, parent, teacher, group or user account); null for a type without a name or an entity that no longer exists. Never the id. */
  readonly entityName: string | null;
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>> | null;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly organizationId: string | null;
  /** 0.74.0: the organization's current name; null when the record has no organization or it can no longer be read. */
  readonly organizationName: string | null;
  readonly schoolId: string | null;
  /** 0.74.0: the school's current name; null when the record has no school or it can no longer be read. */
  readonly schoolName: string | null;
  /** The `timestamp` of §64: when the audited action happened. */
  readonly timestamp: Date;
  // ---- 0.84.0 (owner decision of 2026-12-13): readable, in ONE language (the request's); set by the query service. Optional only for the mapping step below.
  readonly language?: AuditLanguage;
  readonly actionLabel?: string;
  readonly moduleLabel?: string;
  readonly entityTypeLabel?: string | null;
  /** One sentence: who did what to whom (names, not ids). */
  readonly description?: string;
  readonly beforeDetails?: readonly AuditFieldDetail[] | null;
  readonly afterDetails?: readonly AuditFieldDetail[] | null;
}

export const toAuditRecordDto = (r: AuditRecord): AuditRecordDto => ({
  id: r.id,
  eventType: r.eventType ?? null,
  actorUserId: r.actorUserId,
  actorName: null,
  action: r.action,
  module: r.module,
  entityType: r.entityType,
  entityTypeName: auditEntityTypeName(r.entityType),
  entityId: r.entityId,
  entityName: null,
  before: r.before,
  after: r.after,
  ipAddress: r.ipAddress,
  userAgent: r.userAgent,
  organizationId: r.organizationId,
  organizationName: null,
  schoolId: r.schoolId,
  schoolName: null,
  timestamp: r.occurredAt,
});

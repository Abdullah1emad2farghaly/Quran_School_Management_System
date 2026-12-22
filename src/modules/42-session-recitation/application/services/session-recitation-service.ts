import type { UnitOfWork } from '../../../00-shared-kernel/public';
import type { AssignmentDto as MemorizationAssignmentDto, MemorizationService, RecordBatchResultDto as MemorizationBatchDto, SessionMemorizationDto } from '../../../27-memorization/public';
import type { AssignmentDto as RevisionAssignmentDto, RecordBatchResultDto as RevisionBatchDto, RevisionService, SessionRepeatsDto, SessionRevisionDto } from '../../../28-revision/public';
import { recitationError } from '../../domain/errors/recitation-errors';

/**
 * Module 42 — Session Recitation (0.85.0, owner decision of 2026-12-14): ONE endpoint for the Teacher to save the memorization AND the revision of a session, define both
 * next assignments, and read both. It owns NO rule, NO data and NO table: every part is delegated, UNCHANGED, to Module 27 (`MemorizationService`) and Module 28
 * (`RevisionService`) — the same validation, Smart Guard, windows, ranges, matching, events, audit and errors as their former separate endpoints.
 * The only thing it adds is ONE transaction around both parts: either everything of the request is saved, or nothing (the owner's decision). Both services open their
 * transaction with the same Unit of Work, whose nested `run` JOINS the active transaction, so a refusal of any part rolls back the parts already done.
 */
/** 0.94.0: + `repeatAssignment` (the memorization «إعادة»). */
export type RecitationMemorization = Pick<MemorizationService, 'getSessionMemorization' | 'defineAssignment' | 'recordMemorization' | 'findGroupIdOfSession' | 'repeatAssignment'>;
export type RecitationRevision = Pick<RevisionService, 'getSessionRevision' | 'defineAssignment' | 'recordRevision' | 'markRepeat' | 'unmarkRepeat'>;

export interface SessionRecitationServiceDeps {
  readonly memorization: RecitationMemorization;
  readonly revision: RecitationRevision;
  /** The SAME Unit of Work the two services use (nested runs join the outer transaction). */
  readonly unitOfWork: UnitOfWork;
}

export interface SessionRecitationDto {
  readonly sessionId: string;
  readonly memorization: SessionMemorizationDto;
  readonly revision: SessionRevisionDto;
}

export interface RecordRecitationInput {
  /** One GPS reading for the whole request (Smart Guard checks it for each part, exactly as before). */
  readonly gps: unknown;
  /** `[{ studentId, range }]` as in Module 27; absent or empty = no memorization in this request. */
  readonly memorization?: unknown;
  /** `[{ studentId, range }]` as in Module 28; absent or empty = no revision in this request. */
  readonly revision?: unknown;
}

export interface RecitationBatchDto {
  readonly sessionId: string;
  /** null when the request had no memorization part. */
  readonly memorization: MemorizationBatchDto | null;
  /** null when the request had no revision part. */
  readonly revision: RevisionBatchDto | null;
}

export interface DefineRecitationAssignmentsInput {
  /** `[{ studentId?, range }]`, each exactly the body of Module 27's former assignment request; absent or empty = none. */
  readonly memorization?: unknown;
  /** `[{ studentId?, range }]`, each exactly the body of Module 28's former assignment request; absent or empty = none. */
  readonly revision?: unknown;
}

export interface RecitationAssignmentsDto {
  readonly sessionId: string;
  readonly memorization: readonly MemorizationAssignmentDto[];
  readonly revision: readonly RevisionAssignmentDto[];
}

/** A present, non-empty list; anything else that is present is passed through so the owning module answers with its own validation error. */
const partOf = (value: unknown): unknown[] | 'invalid' | null => {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) return 'invalid';
  return value.length === 0 ? null : value;
};
const field = (item: unknown, key: string): unknown => (typeof item === 'object' && item !== null ? (item as Record<string, unknown>)[key] : undefined);

export class SessionRecitationService {
  constructor(private readonly deps: SessionRecitationServiceDeps) {}

  /** The session's memorization and revision, each exactly as its own module answers it (same read rules: the School Manager, the Teacher assigned to the session). */
  async getSession(sessionId: string, userId: string): Promise<SessionRecitationDto> {
    const memorization = await this.deps.memorization.getSessionMemorization(sessionId, userId);
    const revision = await this.deps.revision.getSessionRevision(sessionId, userId);
    return { sessionId, memorization, revision };
  }

  /** The memorization and the revision of several students, in ONE transaction: all of it or none of it. Each part is Module 27's / 28's own atomic batch. */
  recordSession(sessionId: string, userId: string, input: RecordRecitationInput): Promise<RecitationBatchDto> {
    const memorization = partOf(input.memorization);
    const revision = partOf(input.revision);
    if (memorization === null && revision === null) throw recitationError('RECITATION_NOTHING_TO_SAVE');
    return this.deps.unitOfWork.run(async () => ({
      sessionId,
      // An invalid (non-list) part is handed over as sent: the owning module refuses it with its own error.
      memorization: memorization === null ? null : await this.deps.memorization.recordMemorization(sessionId, userId, { gps: input.gps, records: memorization === 'invalid' ? input.memorization : memorization }),
      revision: revision === null ? null : await this.deps.revision.recordRevision(sessionId, userId, { gps: input.gps, records: revision === 'invalid' ? input.revision : revision }),
    }));
  }

  /** The next session's memorization and revision assignments, in ONE transaction: all of them or none. Each one is Module 27's / 28's own `defineAssignment`. */
  defineAssignments(sessionId: string, userId: string, input: DefineRecitationAssignmentsInput): Promise<RecitationAssignmentsDto> {
    const memorization = partOf(input.memorization);
    const revision = partOf(input.revision);
    if (memorization === null && revision === null) throw recitationError('RECITATION_NOTHING_TO_SAVE');
    const items = (part: unknown[] | 'invalid' | null, raw: unknown): unknown[] => (part === null ? [] : part === 'invalid' ? [raw] : part);
    return this.deps.unitOfWork.run(async () => {
      const memorizationOut: MemorizationAssignmentDto[] = [];
      for (const item of items(memorization, input.memorization)) {
        memorizationOut.push(await this.deps.memorization.defineAssignment(sessionId, userId, { studentId: field(item, 'studentId'), range: field(item, 'range') }));
      }
      const revisionOut: RevisionAssignmentDto[] = [];
      for (const item of items(revision, input.revision)) {
        revisionOut.push(await this.deps.revision.defineAssignment(sessionId, userId, { studentId: field(item, 'studentId'), range: field(item, 'range') }));
      }
      return { sessionId, memorization: memorizationOut, revision: revisionOut };
    });
  }

  /**
   * 0.93.0 (owner decision of 2026-12-20): the session's Teacher marks / withdraws a REVISION repeat (the whole GROUP-mode group, or students of an INDIVIDUAL group). A revision-only
   * session action, delegated unchanged to Module 28 (`markRepeat` / `unmarkRepeat`: its rules, window and errors).
   */
  /**
   * 0.94.0 (owner decision of 2026-12-21): the memorization «إعادة»: the session's Teacher gives the same range as this session's memorization assignment as the next session's
   * assignment (the whole GROUP-mode group, or students of an INDIVIDUAL group). Delegated unchanged to Module 27 (`repeatAssignment`: its rules, window and errors).
   */
  async repeatMemorization(sessionId: string, userId: string, input: { readonly studentIds?: unknown }): Promise<{ sessionId: string; assignments: MemorizationAssignmentDto[] }> {
    return { sessionId, assignments: await this.deps.memorization.repeatAssignment(sessionId, userId, { studentIds: input.studentIds }) };
  }

  markRevisionRepeat(sessionId: string, userId: string, input: { readonly studentIds?: unknown }): Promise<SessionRepeatsDto> {
    return this.deps.revision.markRepeat(sessionId, userId, { studentIds: input.studentIds });
  }
  unmarkRevisionRepeat(sessionId: string, userId: string, input: { readonly studentIds?: unknown }): Promise<SessionRepeatsDto> {
    return this.deps.revision.unmarkRepeat(sessionId, userId, { studentIds: input.studentIds });
  }

  /** The group of a session, for the route guard (Module 27's lookup; the same session row for revision). */
  findGroupIdOfSession(sessionId: string): Promise<string> {
    return this.deps.memorization.findGroupIdOfSession(sessionId);
  }
}

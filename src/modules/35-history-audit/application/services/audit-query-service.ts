import { buildPageResult, type PageResult } from '../../../00-shared-kernel/public';
import type { ListQuery } from '../../../04-validation-api/public';
import { auditError } from '../../domain/errors/audit-errors';
import { toAuditRecordDto, type AuditRecordDto, type AuditViewer } from '../dto/audit-dto';
import type { AuditFilter, AuditRepository, AuditVisibility } from '../ports/audit-repository';
import type { AuditScopeDirectory } from '../ports/audit-scope-directory';
import type { AuditNameDirectory } from '../ports/audit-name-directory';
import { presentAuditRecord, referencedEntities } from './audit-presenter';

export interface AuditQueryServiceDeps {
  readonly repository: AuditRepository;
  readonly scopes: Pick<AuditScopeDirectory, 'organizationIdsOf' | 'schoolIdsOf'>;
  /** The CURRENT names of actors (Module 08 `IdentityService.findManyByIds`, wired by the composition root), read once per page. Optional: without it `actorName` is null. */
  readonly actors?: { findManyByIds(ids: readonly string[]): Promise<ReadonlyArray<{ readonly id: string; readonly fullName: string | null }>> };
  /** 0.74.0: names of the target entities and of the records' organizations / schools, asked once per page (optional: without it those names are null). */
  readonly names?: AuditNameDirectory;
}

const NOTHING: AuditVisibility = { all: false, organizationIds: [], schoolIds: [] };

/**
 * Reads of the audit trail (approved Module 35 decision): the Main Admin reads everything; an Organization Manager reads the records of the organizations they
 * administer; a School Manager reads the records of the schools they manage. Any other role, and any record without a scope (identity, roles...), is Main Admin only.
 * The route guard (Authorization Engine) decides who may call at all; THIS decides what a permitted caller can see, from the server's own links and the session's
 * active role, never from anything the client sends. Every query is restricted by the visibility, so a filter can narrow results but never widen them.
 * 0.72.0: an Organization Manager / School Manager sees ONLY the session's ACTIVE organization / school (still checked against the server's links); no entity, or one the account
 * does not hold, sees nothing. `filter[organizationId]` / `filter[schoolId]` of anything else therefore give an empty page, never another organization's records.
 */
export class AuditQueryService {
  constructor(private readonly deps: AuditQueryServiceDeps) {}

  async list(viewer: AuditViewer, query: ListQuery, filter: AuditFilter): Promise<PageResult<AuditRecordDto>> {
    const visibility = await this.visibilityOf(viewer);
    const { items, total } = await this.deps.repository.list(visibility, filter, {
      newestFirst: (query.sort[0]?.direction ?? 'desc') === 'desc',
      page: query.page,
    });
    return buildPageResult(await this.withActorNames(items.map(toAuditRecordDto), viewer), total, query.page);
  }

  /** A record that does not exist and one outside the caller's scope answer the same 404. */
  async get(viewer: AuditViewer, id: string): Promise<AuditRecordDto> {
    const record = await this.deps.repository.findVisibleById(await this.visibilityOf(viewer), id);
    if (!record) throw auditError('AUDIT_RECORD_NOT_FOUND');
    return (await this.withActorNames([toAuditRecordDto(record)], viewer))[0]!;
  }

  /**
   * One batch lookup per page for the actors and one for the other names; a deleted or unnamed actor or entity keeps null (its id is still shown). Only the ids of records the
   * caller may ALREADY see are asked, so no name from outside the caller's scope can appear (0.74.0).
   * 0.84.0: the same single lookup also names every person, group, school, organization or country an id of `before` / `after` points to (only ids carried by records the
   * caller may already see), then each record gets its readable fields in the viewer's language.
   */
  private async withActorNames(records: AuditRecordDto[], viewer: AuditViewer): Promise<AuditRecordDto[]> {
    if (records.length === 0) return records;
    const language = viewer.language ?? 'ar';
    let out = records;
    let refNames: ReadonlyMap<string, string> = new Map();
    let actorNames: ReadonlyMap<string, string | null> = new Map();
    const ids = [...new Set(records.map((r) => r.actorUserId).filter((id): id is string => typeof id === 'string'))];
    if (this.deps.actors && ids.length > 0) {
      const names = new Map((await this.deps.actors.findManyByIds(ids)).map((u) => [u.id, u.fullName]));
      actorNames = names;
      out = out.map((r) => (r.actorUserId !== null && names.get(r.actorUserId) ? { ...r, actorName: names.get(r.actorUserId) ?? null } : r));
    }
    if (this.deps.names) {
      const distinct = <T>(values: T[], key: (v: T) => string) => [...new Map(values.map((v) => [key(v), v])).values()];
      const names = await this.deps.names.namesOf({
        organizationIds: [...new Set(out.map((r) => r.organizationId).filter((id): id is string => id !== null))],
        schoolIds: [...new Set(out.map((r) => r.schoolId).filter((id): id is string => id !== null))],
        entities: distinct([...out.map((r) => ({ type: r.entityType, id: r.entityId })), ...out.flatMap((r) => referencedEntities(r))], (e) => `${e.type}:${e.id}`),
      });
      refNames = names.entities;
      out = out.map((r) => ({
        ...r,
        entityName: names.entities.get(`${r.entityType}:${r.entityId}`) ?? null,
        organizationName: r.organizationId !== null ? (names.organizations.get(r.organizationId) ?? null) : null,
        schoolName: r.schoolId !== null ? (names.schools.get(r.schoolId) ?? null) : null,
      }));
    }
    const nameOf = (type: string, id: string): string | undefined => refNames.get(`${type}:${id}`) ?? (type === 'User' ? actorNames.get(id) ?? undefined : undefined);
    return out.map((r) => presentAuditRecord(r, nameOf, language));
  }

  private async visibilityOf(viewer: AuditViewer): Promise<AuditVisibility> {
    switch (viewer.activeRole) {
      case 'MAIN_ADMIN':
        return { all: true };
      case 'ORGANIZATION_MANAGER': {
        const entity = viewer.activeEntityId;
        if (typeof entity !== 'string' || entity === '') return NOTHING;
        return (await this.deps.scopes.organizationIdsOf(viewer.userId)).includes(entity) ? { all: false, organizationIds: [entity], schoolIds: [] } : NOTHING;
      }
      case 'SCHOOL_MANAGER': {
        const entity = viewer.activeEntityId;
        if (typeof entity !== 'string' || entity === '') return NOTHING;
        return (await this.deps.scopes.schoolIdsOf(viewer.userId)).includes(entity) ? { all: false, organizationIds: [], schoolIds: [entity] } : NOTHING;
      }
      default:
        return NOTHING;
    }
  }
}

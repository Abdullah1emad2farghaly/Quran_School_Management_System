import type { TransactionContext } from '../../../00-shared-kernel/public';
import type { RoleCode } from '../../../09-roles-permissions/public';
import type { RegionManagerService } from './region-manager-service';
import type { SchoolService } from './school-service';

/** The role and ENTITY a session acts with (`req.auth.activeRole` / `req.auth.activeEntityId`). */
export interface ActingContext {
  readonly role: RoleCode | null;
  /** `null` = no entity selected (entity-bound operations are denied); a string = the validated entity of the session. */
  readonly activeEntityId: string | null;
}

/**
 * Does the session's active entity allow acting in this school? The entity of a SCHOOL_MANAGER or a TEACHER IS a school, so it must be this school; an
 * `undefined` entity means "no session" (a system caller) and narrows nothing; `null` (no entity selected) never allows.
 */
export function entityAllowsSchool(activeEntityId: string | null | undefined, schoolId: string): boolean {
  if (activeEntityId === undefined) return true;
  return activeEntityId !== null && activeEntityId === schoolId;
}

export interface SchoolManagementQuery {
  readonly userId: string;
  readonly role: RoleCode;
  readonly schoolId: string;
  /** Absent for non-session callers; `null` when the session has no entity selected. */
  readonly activeEntityId?: string | null;
}

export interface SchoolManagementAccessDeps {
  readonly schools: Pick<SchoolService, 'isSchoolManager'>;
  readonly regions: Pick<RegionManagerService, 'isSchoolInScope'>;
}

/**
 * THE single answer to "may this user manage this school as this role, in the entity they act in": every school-scoped resource module (Teachers, Students,
 * Groups, Parents, Attendance...) asks it instead of calling `isSchoolManager` itself, so Role + Entity + Scope are decided in one place:
 *  - SCHOOL_MANAGER: an ACTIVE manager link to exactly this school AND (with a session) the active entity is this school;
 *  - REGION_MANAGER: the session's ACTIVE assignment is still effective, belongs to this user, and the school is of ITS organization and inside ITS unit's subtree.
 *    A region manager without an active entity, or with another user's assignment id, is never allowed; assignments are never merged;
 *  - any other role: false (the module's own rules decide what else exists).
 */
export class SchoolManagementAccess {
  constructor(private readonly deps: SchoolManagementAccessDeps) {}

  async canManage(query: SchoolManagementQuery, tx?: TransactionContext): Promise<boolean> {
    switch (query.role) {
      case 'SCHOOL_MANAGER':
        return entityAllowsSchool(query.activeEntityId, query.schoolId) && this.deps.schools.isSchoolManager(query.userId, query.schoolId, tx);
      case 'REGION_MANAGER':
        return typeof query.activeEntityId === 'string' && this.deps.regions.isSchoolInScope(query.userId, query.activeEntityId, query.schoolId, tx);
      default:
        return false;
    }
  }
}

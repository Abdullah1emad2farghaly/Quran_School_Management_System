import { createPersonAccountEditGuard, type PersonAccountEditGuard } from '../modules/17-parents/public';
import { getParentService } from './parents';
import { getRoleService } from './roles';
import { getSchoolManagementAccess } from './schools';
import { getTeacherService } from './teachers';

let guard: PersonAccountEditGuard | undefined;

/**
 * 0.81.0: the production guard of a manager's change to a Parent / Teacher login account (Module 17 `createPersonAccountEditGuard`), over the public contracts of Modules 09
 * (roles), 16 (school management access), 17 (Parent links) and 18 (Teacher links). Every dependency is reached lazily (inside the calls): `parents.ts` and `teachers.ts`
 * import this file and are imported by it, and nothing touches the database at import.
 */
export function getPersonAccountEditGuard(): PersonAccountEditGuard {
  guard ??= createPersonAccountEditGuard({
    roles: { listActiveRoles: (userId, tx) => getRoleService().listActiveRoles(userId, tx) },
    schoolLinkSources: [
      async (userId, tx) => {
        const parent = await getParentService().findByUserId(userId, tx);
        return parent ? getParentService().listActiveSchoolIds(parent.id, tx) : [];
      },
      async (userId, tx) => {
        const teacher = await getTeacherService().findByUserId(userId, tx);
        return teacher ? getTeacherService().listActiveSchoolIds(teacher.id, tx) : [];
      },
    ],
    access: { canManage: (query, tx) => getSchoolManagementAccess().canManage(query, tx) },
  });
  return guard;
}

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
/** Source without comments, so rules about CODE are not tripped by prose. */
const code = (path: string) => read(path).split('\n').filter((line) => !/^\s*(\*|\/\*|\/\/)/.test(line)).join('\n');
function files(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(join(root, dir))) {
    const full = join(dir, name);
    if (statSync(join(root, full)).isDirectory()) files(full, found);
    else if (name.endsWith('.ts')) found.push(full);
  }
  return found;
}

describe('production wiring of the Role + Entity model', () => {
  it('the session service is built WITH the entity resolver and no longer picks "the first managed school"', () => {
    const sessions = code('src/config/sessions.ts');
    expect(sessions).toMatch(/entities:\s*createActiveEntityResolver\(\)/);
    expect(sessions).not.toMatch(/listManagedSchoolIds|managedSchools|findManagedSchoolId/);
    expect(code('src/modules/10-sessions-jwt/application/services/session-service.ts')).not.toMatch(/\)\[0\]/);
  });

  it('the Authorization Engine is configured with the entity-bound roles, and those are exactly the four roles that act in an entity', () => {
    expect(code('src/config/authorization.ts')).toMatch(/entityBoundRoles:\s*ENTITY_BOUND_ROLES/);
    expect(code('src/config/authorization.ts')).toMatch(/ENTITY_BOUND_ROLES = Object\.freeze\(\['ORGANIZATION_MANAGER', 'REGION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER'\]/);
  });

  it('the Teacher entity comes from ACTIVE teaching links (Module 18), never from the school manager relation', () => {
    const resolver = code('src/config/active-entities.ts');
    const teacher = resolver.slice(resolver.indexOf("case 'TEACHER'"), resolver.indexOf("case 'REGION_MANAGER'"));
    expect(teacher).toMatch(/getTeacherService\(\)\.listActiveSchoolIds/);
    expect(teacher).not.toMatch(/listManagedSchoolIds|isSchoolManager/);
    expect(resolver).toMatch(/school\.status === 'ACTIVE'/); // inactive schools are never selectable
  });

  it('region assignments are mounted on the organizations router and every one of them is guarded by a REGION permission of the engine', () => {
    const routes = code('src/modules/16-schools/presentation/http/organization-routes.ts');
    expect(routes).toMatch(/getRegionManagers/);
    for (const permission of ['REGION_ASSIGN', 'REGION_LIST', 'REGION_REVOKE']) expect(routes).toContain(`SchoolPermissions.${permission}`);
    expect(code('src/app/routes/index.ts')).toMatch(/getRegionManagers:\s*getRegionManagerService/);
  });
});

describe('the retired administrative roles are gone from the active model', () => {
  it('no source file under src/ mentions GOVERNORATE_MANAGER, CENTER_MANAGER or VILLAGE_MANAGER', () => {
    const offenders = files('src').filter((f) => /GOVERNORATE_MANAGER|CENTER_MANAGER|VILLAGE_MANAGER/.test(read(f)));
    expect(offenders).toEqual([]);
  });

  it('only the migration knows them (to revoke and record them), and it never deletes user_roles rows', () => {
    const migration = read('database/migrations/20261127100000-region-manager-model.js');
    expect(migration).toMatch(/legacy_role_migration_exceptions/);
    expect(migration).not.toMatch(/DELETE FROM user_roles/i);
    expect(migration).toMatch(/NO_ORGANIZATION_OR_AREA_RECORDED/);
  });
});

describe('module boundaries and country independence', () => {
  const deep = /from '(\.\.\/)+\d{2}-[a-z-]+\/(domain|application|infrastructure|presentation)\b/;
  const crossModule = (dir: string, own: string) => files(dir).filter((f) => new RegExp(`from '(\\.\\./)+(?!${own})\\d{2}-[a-z-]+/(domain|application|infrastructure|presentation)\\b`).test(read(f)));

  it('Modules 10, 12 and 16 reach other modules only through their public contracts', () => {
    expect(crossModule('src/modules/10-sessions-jwt', '10-')).toEqual([]);
    expect(crossModule('src/modules/12-authorization-engine', '12-')).toEqual([]);
    expect(crossModule('src/modules/16-schools', '16-')).toEqual([]);
    expect(deep.test(code('src/config/active-entities.ts'))).toBe(false);
  });

  it('Module 12 and Module 13 know nothing about Region Managers (Module 16 supplies the proof through the composition root)', () => {
    for (const f of [...files('src/modules/12-authorization-engine'), ...files('src/modules/13-organization-core')]) {
      expect(read(f), f).not.toMatch(/16-schools|RegionManager|region_manager/);
    }
  });

  it('only Module 16 touches the region tables', () => {
    const users = files('src').filter((f) => /region_manager_(assignments|locks)/.test(read(f)));
    expect(users.every((f) => f.startsWith(join('src', 'modules', '16-schools')))).toBe(true);
    expect(users.length).toBeGreaterThan(0);
  });

  it('the hierarchy is Module 41 data: no country, level name or id is hard-coded in the region, entity or authorization code', () => {
    const checked = [
      'src/modules/16-schools/application/services/region-manager-service.ts',
      'src/modules/16-schools/application/services/school-management-access.ts',
      'src/modules/16-schools/infrastructure/persistence/sequelize/repositories/sequelize-region-manager-repository.ts',
      'src/modules/10-sessions-jwt/domain/services/active-entity.ts',
      'src/config/active-entities.ts',
    ];
    for (const f of checked) expect(code(f), f).not.toMatch(/egypt|samalut|minya|governorate|markaz|village|'[0-9a-f]{8}-[0-9a-f]{4}-/i);
    expect(code('src/modules/41-administrative-geography/application/services/administrative-geography-service.ts')).toMatch(/type\.isTerminal/); // eligibility is the configured terminal flag
  });
});

describe('school-scoped modules no longer decide manager access on their own', () => {
  it('Teachers, Parents, Students and Groups authorize through SchoolManagementAccess (role + entity + scope), not isSchoolManager', () => {
    for (const f of [
      'src/modules/18-teachers/application/services/teacher-authorization.ts',
      'src/modules/17-parents/application/services/parent-authorization.ts',
      'src/modules/19-students/application/services/student-authorization.ts',
      'src/modules/20-groups/application/services/group-authorization.ts',
    ]) {
      expect(code(f), f).not.toMatch(/isSchoolManager\(/);
      expect(code(f), f).toMatch(/access\.canManage\(/);
    }
  });

  it('a Region Manager never gets create/list on organization-level resources, organization settings or assignment management', () => {
    const auth = code('src/modules/16-schools/application/services/school-authorization.ts');
    const regionOnly = auth.slice(auth.indexOf('REGION_ASSIGN, SchoolPermissions.REGION_REVOKE'));
    expect(regionOnly).toMatch(/roles: \['ORGANIZATION_MANAGER'\]/);
    expect(regionOnly).not.toMatch(/REGION_MANAGER/);
  });

  it('the new migration exists once, is forward-only and keeps history', () => {
    expect(existsSync(join(root, 'database/migrations/20261127100000-region-manager-model.js'))).toBe(true);
    const migration = read('database/migrations/20261127100000-region-manager-model.js');
    expect(migration).toMatch(/async down\(\)\s*\{\s*throw new Error/);
  });
});

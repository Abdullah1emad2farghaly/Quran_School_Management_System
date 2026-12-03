import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/modules/00-shared-kernel/public';
import { OrganizationStatisticsService } from '../../../src/modules/16-schools/public';

const ORG = 'org-a';
const codeOf = (p: Promise<unknown>) => p.then(() => 'NO_ERROR', (e: unknown) => (e instanceof AppError ? e.code : `NOT_APP_ERROR:${String(e)}`));

function fixture() {
  const calls: string[] = [];
  const service = new OrganizationStatisticsService({
    schools: {
      listActiveSchoolIdsOfOrganization: async (id) => (calls.push(`schools:${id}`), ['s1', 's2', 's3']),
      countSchoolsByStatusOfOrganization: async (id) => (calls.push(`status-counts:${id}`), { ACTIVE: 3, PENDING: 2, INACTIVE: 1, REJECTED: 4 }),
    },
    counters: {
      countActiveGroups: async (id, schoolIds) => (calls.push(`groups:${id}:${schoolIds.join(',')}`), 7),
      countActiveStudents: async (id, schoolIds) => (calls.push(`students:${id}:${schoolIds.join(',')}`), 42),
    },
  });
  return { service, calls };
}

describe('OrganizationStatisticsService', () => {
  it('counts the ACTIVE schools, then the groups and students of exactly those schools, for the active organization', async () => {
    const { service, calls } = fixture();
    expect(await service.statisticsOf(ORG, { role: 'ORGANIZATION_MANAGER', activeEntityId: ORG })).toEqual({ organizationId: ORG, schoolsCount: 3, groupsCount: 7, studentsCount: 42 });
    expect(calls).toEqual([`schools:${ORG}`, `groups:${ORG}:s1,s2,s3`, `students:${ORG}:s1,s2,s3`]);
  });

  it('refuses (403 ACCESS_DENIED, nothing read) another organization, no entity, an absent session context and every other role', async () => {
    const refused = [
      { role: 'ORGANIZATION_MANAGER', activeEntityId: 'org-b' },
      { role: 'ORGANIZATION_MANAGER', activeEntityId: null },
      { role: 'ORGANIZATION_MANAGER' },
      { role: 'SCHOOL_MANAGER', activeEntityId: ORG },
      { role: 'REGION_MANAGER', activeEntityId: ORG },
      { role: 'MAIN_ADMIN', activeEntityId: ORG },
      undefined,
    ];
    for (const actor of refused) {
      const { service, calls } = fixture();
      expect(await codeOf(service.statisticsOf(ORG, actor as never)), JSON.stringify(actor)).toBe('ACCESS_DENIED');
      expect(calls).toEqual([]);
    }
  });

  it('0.72.0 dashboard: counts per status from the database, total = their sum, pending requests = PENDING schools', async () => {
    const { service, calls } = fixture();
    expect(await service.dashboardOf(ORG, { role: 'ORGANIZATION_MANAGER', activeEntityId: ORG })).toEqual({
      organizationId: ORG,
      schools: { total: 10, active: 3, pending: 2, inactive: 1, rejected: 4 },
      schoolRequests: { pending: 2 },
    });
    expect(calls).toEqual([`status-counts:${ORG}`]);
  });

  it('0.72.0 dashboard: the same refusals as the statistics, before anything is read', async () => {
    for (const actor of [{ role: 'ORGANIZATION_MANAGER', activeEntityId: 'org-b' }, { role: 'ORGANIZATION_MANAGER', activeEntityId: null }, { role: 'ORGANIZATION_MANAGER', activeEntityId: '' }, { role: 'ORGANIZATION_MANAGER' }, { role: 'SCHOOL_MANAGER', activeEntityId: ORG }, { role: 'REGION_MANAGER', activeEntityId: ORG }, undefined]) {
      const { service, calls } = fixture();
      expect(await codeOf(service.dashboardOf(ORG, actor as never)), JSON.stringify(actor)).toBe('ACCESS_DENIED');
      expect(calls).toEqual([]);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { OrganizationUserService, foldName, matchesUserSearch, type OrganizationUserLink } from '../../../src/modules/16-schools/public';

const ORG = 'org-1';
type FakeUser = { id: string; phone: string; fullName: string | null; isActive: boolean };

function build(links: Partial<Record<OrganizationUserLink, string[]>>, users: FakeUser[]) {
  const asked: string[][] = [];
  const service = new OrganizationUserService({
    sources: (Object.keys(links) as OrganizationUserLink[]).map((link) => ({ link, listUserIds: async (organizationId) => (organizationId === ORG ? links[link]! : []) })),
    identity: { findManyByIds: async (ids: readonly string[]) => { asked.push([...ids]); return users.filter((u) => ids.includes(u.id)) as never; } },
  });
  return { service, asked };
}

const USERS: FakeUser[] = [
  { id: 'u1', phone: '+201001234567', fullName: 'محمد أحمد علي', isActive: true },
  { id: 'u2', phone: '+201112223334', fullName: 'أحمد سعيد حسن', isActive: true },
  { id: 'u3', phone: '+201223334445', fullName: 'إبراهيم خالد عمر', isActive: false }, // inactive: cannot be appointed
  { id: 'u4', phone: '+201554445556', fullName: null, isActive: true },
];

describe('the users linked to an organization', () => {
  it('lists every linked user once (several links merged), only ACTIVE accounts, sorted by name, from ONE batched identity read', async () => {
    const { service, asked } = build({ TEACHER: ['u1', 'u2', 'u3'], PARENT: ['u1', 'u4'], SCHOOL_MANAGER: ['u2'] }, USERS);
    const list = await service.list(ORG);
    expect(list.map((u) => u.id)).toEqual(['u2', 'u1', 'u4']); // by name (أحمد < محمد), no name last; u3 is inactive
    expect(list.find((u) => u.id === 'u1')!.linkedAs).toEqual(['TEACHER', 'PARENT']);
    expect(list.find((u) => u.id === 'u2')!.linkedAs).toEqual(['TEACHER', 'SCHOOL_MANAGER']);
    expect(list[0]).toEqual({ id: 'u2', fullName: 'أحمد سعيد حسن', phone: '+201112223334', linkedAs: ['TEACHER', 'SCHOOL_MANAGER'] });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.sort()).toEqual(['u1', 'u2', 'u3', 'u4']);
  });

  it('returns an empty list (and reads no identity) when nobody is linked, or for an organization with no links', async () => {
    const { service, asked } = build({ TEACHER: ['u1'] }, USERS);
    expect(await service.list('another-org')).toEqual([]);
    expect(asked).toHaveLength(0);
    expect(await build({}, USERS).service.list(ORG)).toEqual([]);
  });

  it('searches by name (every word, spelling variants ignored) or by phone (a leading 0 is ignored)', async () => {
    const { service } = build({ TEACHER: ['u1', 'u2', 'u4'] }, USERS);
    const ids = async (search: string) => (await service.list(ORG, search)).map((u) => u.id);
    expect(await ids('احمد')).toEqual(['u2', 'u1']); // أ -> ا
    expect(await ids('محمد علي')).toEqual(['u1']);
    expect(await ids('  سعيد  ')).toEqual(['u2']);
    expect(await ids('01001234567')).toEqual(['u1']);
    expect(await ids('+20 100 123')).toEqual(['u1']);
    expect(await ids('1112223334')).toEqual(['u2']);
    expect(await ids('٠١٥٥٤')).toEqual(['u4']); // Arabic-Indic digits
    expect(await ids('nobody')).toEqual([]);
    expect(await ids('')).toEqual(['u2', 'u1', 'u4']);
    expect((await service.list(ORG)).length).toBe(3);
  });
});

describe('search helpers', () => {
  it('folds Arabic spelling variants, diacritics and tatweel', () => {
    expect(foldName('  إِبْرَاهِيم   مُحَمَّد ')).toBe(foldName('ابراهيم محمد'));
    expect(foldName('فاطمة')).toBe(foldName('فاطمه'));
    expect(foldName('عـلـي')).toBe('علي');
  });

  it('a name-only search never matches a phone by accident, and an account without a name is found by phone only', () => {
    expect(matchesUserSearch({ fullName: 'علي', phone: '+201001234567' }, 'علي')).toBe(true);
    expect(matchesUserSearch({ fullName: null, phone: '+201001234567' }, 'علي')).toBe(false);
    expect(matchesUserSearch({ fullName: null, phone: '+201001234567' }, '1234')).toBe(true);
    expect(matchesUserSearch({ fullName: 'علي 123', phone: '+201001234567' }, 'x1234')).toBe(false);
  });
});

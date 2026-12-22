import type { GroupCurrentSurah, GroupCurrentSurahLookup } from '../modules/20-groups/public';
import { getMemorizationService } from './memorization';
import { getQuranStructureService } from './quran';

/**
 * 0.94.0 (owner decision of 2026-12-21): Module 20's `GroupCurrentSurahLookup` answered by Module 27's public read (`MemorizationService.currentSurahOfGroups`: the surah where
 * the group's newest ACTIVE shared memorization assignment ends) and Module 21's surah names. Kept in its own file so the groups and memorization composition files do not
 * import each other.
 */
export function getGroupCurrentSurahLookup(): GroupCurrentSurahLookup {
  return {
    async currentSurahOfGroups(groupIds, tx) {
      const numbers = await getMemorizationService().currentSurahOfGroups(groupIds, tx);
      if (numbers.size === 0) return new Map<string, GroupCurrentSurah>();
      const names = new Map((await getQuranStructureService().listSurahs()).map((s) => [s.number, s.nameAr] as const));
      return new Map([...numbers].map(([groupId, number]) => [groupId, { number, name: names.get(number) ?? String(number) }] as const));
    },
  };
}

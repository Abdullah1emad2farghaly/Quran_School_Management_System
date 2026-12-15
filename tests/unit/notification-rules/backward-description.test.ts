import { describe, expect, it } from 'vitest';
import { describeRange } from '../../../src/modules/32-notification-rules/public';

/** 0.89.0: a BACKWARD range that continues into an earlier surah is told by its exact ayah span, never as a page / quarter interval. */
const quran = {
  surahName: async (n: number) => ({ 1: 'الفاتحة', 2: 'البقرة' })[n] ?? `سورة ${n}`,
  ayahLocation: async (surah: number) => (surah === 2 ? { firstPage: 48, lastPage: 49, quarter: 8 } : { firstPage: 1, lastPage: 1, quarter: 1 }),
} as never;

describe('the parent is told a BACKWARD range in reading order', () => {
  it('البقرة 280 → الفاتحة 3, as an ayah span whatever the unit', async () => {
    const range = { unit: 'PAGES', amount: 2, first: { surah: 2, ayah: 280 }, last: { surah: 1, ayah: 3 }, ayahCount: 10 };
    const d = await describeRange(range, quran);
    expect(d).toEqual({ shape: 'AYAHS', params: { span: 'البقرة 2:280 → الفاتحة 1:3', ayahCount: 10 } });
  });

  it('SURAHS backward counts the surahs correctly', async () => {
    const range = { unit: 'SURAHS', amount: 2, first: { surah: 2, ayah: 1 }, last: { surah: 1, ayah: 7 }, ayahCount: 293 };
    expect((await describeRange(range, quran)).params).toMatchObject({ surahCount: 2, surahs: 'البقرة (2) → الفاتحة (1)' });
  });
});

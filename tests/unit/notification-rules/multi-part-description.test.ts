import { describe, expect, it } from 'vitest';
import { describeRange } from '../../../src/modules/32-notification-rules/public';

/** 0.93.0: a revision range of several parts is told part by part (its first-to-last span would wrongly include everything between the parts). */
const quran = {
  surahName: async (n: number) => ({ 35: 'فاطر', 62: 'الجمعة', 66: 'التحريم' })[n] ?? `سورة ${n}`,
  ayahLocation: async () => ({ firstPage: 1, lastPage: 1, quarter: 1 }),
} as never;
const part = (first: [number, number], last: [number, number], ayahCount: number) => ({ unit: 'SURAHS', amount: 1, first: { surah: first[0], ayah: first[1] }, last: { surah: last[0], ayah: last[1] }, ayahCount });

describe('the parent is told a revision assignment of several parts', () => {
  it('فاطر + الجمعة → التحريم: each part by its exact span, joined with " + "', async () => {
    const range = { ...part([35, 1], [66, 12], 109), parts: [part([35, 1], [35, 45], 45), part([62, 1], [66, 12], 64)] };
    expect(await describeRange(range, quran)).toEqual({ shape: 'AYAHS', params: { span: 'فاطر 35:1 → 35:45 + الجمعة 62:1 → التحريم 66:12', ayahCount: 109 } });
  });

  it('a one-part range is told as before', async () => {
    expect((await describeRange({ ...part([35, 1], [35, 45], 45), parts: [part([35, 1], [35, 45], 45)] }, quran)).shape).toBe('SURAHS');
  });
});

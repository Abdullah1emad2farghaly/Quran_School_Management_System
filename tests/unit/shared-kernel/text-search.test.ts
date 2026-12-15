import { describe, expect, it } from 'vitest';
import {
  nameMatchesSearch, nameSearchPatterns, personMatchesSearch, phoneMatchesSearch, phoneSearchFragments,
} from '../../../src/modules/00-shared-kernel/public';

/** 0.86.0 (owner decision of 2026-12-14): the search rule of the Parent, Teacher and Student lists. */
describe('name search', () => {
  it('every word must appear, in any order, part of a word is enough', () => {
    expect(nameMatchesSearch('أحمد محمد علي', 'محمد')).toBe(true);
    expect(nameMatchesSearch('أحمد محمد علي', 'علي احمد')).toBe(true);
    expect(nameMatchesSearch('أحمد محمد علي', 'حمد')).toBe(true);
    expect(nameMatchesSearch('أحمد محمد علي', 'محمد حسن')).toBe(false);
  });

  it('ا أ إ آ, ه ة and ي ى are the same letter for the search (never for the stored name); tatweel and short vowels typed are ignored', () => {
    expect(nameMatchesSearch('أحمد محمد علي', 'احمد')).toBe(true);
    expect(nameMatchesSearch('إبراهيم خالد حسن', 'ابراهيم')).toBe(true);
    expect(nameMatchesSearch('آمنة سعيد علي', 'امنه')).toBe(true);
    expect(nameMatchesSearch('فاطمة محمد علي', 'فاطمه')).toBe(true);
    expect(nameMatchesSearch('مصطفى محمد علي', 'مصطفي')).toBe(true);
    expect(nameMatchesSearch('أحمد محمد علي', 'أَحْـمد')).toBe(true);
    expect(nameMatchesSearch('أحمد محمد علي', 'احمس')).toBe(false);
  });

  it('Latin case is ignored; regular-expression characters typed are literal', () => {
    expect(nameMatchesSearch('Omar Ali Hassan', 'omar')).toBe(true);
    expect(nameMatchesSearch('Omar Ali Hassan', '.*')).toBe(false);
    expect(nameSearchPatterns('a.b(')).toEqual(['a\\.b\\(']);
    expect(nameSearchPatterns('احمد')).toEqual(['[اأإآ]حمد']);
    expect(nameSearchPatterns('   ')).toEqual([]);
  });
});

describe('phone search', () => {
  const PHONE = '+201012345678';
  it('part of the number (3+ digits) in any typing: local 0, +20, 00 20, Arabic digits, spaces and dashes', () => {
    for (const typed of ['5678', '010', '01012345678', '+201012345678', '00201012345678', '٠١٠١٢٣٤', '010-123 45']) expect(phoneMatchesSearch(PHONE, typed), typed).toBe(true);
    for (const typed of ['99', '12', '0109', 'أحمد', '5678x']) expect(phoneMatchesSearch(PHONE, typed), typed).toBe(false);
    expect(phoneSearchFragments('01012345678')).toEqual(['01012345678', '1012345678']);
  });

  it('a person is found by name OR by phone', () => {
    const person = { fullName: 'أحمد محمد علي', phone: PHONE };
    expect(personMatchesSearch(person, 'احمد')).toBe(true);
    expect(personMatchesSearch(person, '5678')).toBe(true);
    expect(personMatchesSearch(person, 'سعيد')).toBe(false);
    expect(personMatchesSearch({ fullName: null, phone: null }, '5678')).toBe(false);
  });
});

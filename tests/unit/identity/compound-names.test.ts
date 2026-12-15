import { describe, expect, it } from 'vitest';
import { checkPersonName, personNameParts } from '../../../src/modules/08-identity-core/public';
import { normalizeStudentName, studentNameMatchesParent } from '../../../src/modules/19-students/domain/value-objects/student-name';

/** 0.87.0 (owner decision of 2026-12-14): a compound name (عبد الله, أبو بكر, صلاح الدين, فتح الله, سيف الإسلام...) is ONE part of a three-part name. */
describe('compound names', () => {
  it('joins a prefix word with the next word and a word with its suffix words; the typed text is kept', () => {
    expect(personNameParts('صلاح الدين محمد علي')).toEqual(['صلاح الدين', 'محمد', 'علي']);
    expect(personNameParts('محمد عبد الله علي')).toEqual(['محمد', 'عبد الله', 'علي']);
    expect(personNameParts('عبد الرحمن أبو بكر سيف الإسلام')).toEqual(['عبد الرحمن', 'أبو بكر', 'سيف الإسلام']);
    expect(personNameParts('ابو بكر جاد الحق فتح الله')).toEqual(['ابو بكر', 'جاد الحق', 'فتح الله']);
    expect(personNameParts('أحمد محمد علي')).toEqual(['أحمد', 'محمد', 'علي']);
    expect(personNameParts('عبد')).toEqual(['عبد']); // nothing to join
  });

  it('a Teacher / Parent name with a compound part is a valid three-part name; four simple words are still refused', () => {
    expect(checkPersonName('صلاح الدين محمد علي')).toEqual({ ok: true, name: 'صلاح الدين محمد علي' });
    expect(checkPersonName('محمد عبد الله علي').ok).toBe(true);
    expect(checkPersonName('عبد الله عبد الرحمن نور الدين').ok).toBe(true);
    expect(checkPersonName('أحمد محمد علي حسن')).toEqual({ ok: false, reason: 'WRONG_PART_COUNT' });
    expect(checkPersonName('صلاح الدين محمد')).toEqual({ ok: false, reason: 'WRONG_PART_COUNT' }); // two parts
  });

  it('a Student\'s compound first name, and a Parent\'s compound first name, match part by part', () => {
    expect(normalizeStudentName('عبد الله أحمد محمد')).toBe('عبد الله أحمد محمد');
    expect(() => normalizeStudentName('عبد الله أحمد')).toThrow(); // two parts
    expect(studentNameMatchesParent('عبد الله أحمد محمد', 'أحمد محمد علي')).toBe(true);
    expect(studentNameMatchesParent('عمر صلاح الدين محمد', 'صلاح الدين محمد علي')).toBe(true);
    expect(studentNameMatchesParent('عمر صلاح محمد', 'صلاح الدين محمد علي')).toBe(false);
    expect(studentNameMatchesParent('مريم محمد عبد الله', 'محمد عبد الله علي')).toBe(true);
  });
});

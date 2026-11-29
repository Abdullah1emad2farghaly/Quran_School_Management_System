/**
 * Locale fallback (the project's standard: the requested locale, then the system default `ar`, then `en`; a country's own default locale
 * is tried right after the requested one). Never country-specific logic: the country's default locale is DATA.
 */
export const SYSTEM_FALLBACK_LOCALES: readonly string[] = ['ar', 'en'];

export function buildLocaleChain(requested: string, countryDefaultLocale?: string | null): string[] {
  const chain = [requested, countryDefaultLocale ?? '', ...SYSTEM_FALLBACK_LOCALES].filter((l) => l !== '');
  return [...new Set(chain)];
}

/**
 * The translation for the first locale of the chain that has one; when none matches, the first available translation in locale order
 * (deterministic), so a name is never lost. Returns undefined only when there are no translations at all.
 */
export function pickTranslation<T extends { readonly locale: string }>(translations: readonly T[], chain: readonly string[]): T | undefined {
  for (const locale of chain) {
    const found = translations.find((t) => t.locale === locale);
    if (found) return found;
  }
  return [...translations].sort((a, b) => a.locale.localeCompare(b.locale))[0];
}

const LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
export const isLocaleTag = (value: unknown): value is string => typeof value === 'string' && LOCALE_PATTERN.test(value);

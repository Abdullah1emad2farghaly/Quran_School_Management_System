import type { CountrySeedModule, SeedUnit } from './country-seed-module';

/**
 * EGYPT seed module (data only).
 *
 * COVERAGE (honest): the country, ONE administrative scheme, five division types with their rules, the 27 governorates and, for MINYA
 * GOVERNORATE only, its nine markaz and New Minya City. Nothing else is seeded.
 *
 * LOCALITIES ARE NOT DATA. Villages, ezbas, nagaa/hamlets, tabi' units, shiyakha and neighborhoods are NOT administrative units here:
 * after the last formal level the user types the locality name as free text (stored in the school's existing `village_name`). For that
 * reason there is no `village` division type in this scheme (a selector must never be offered for it).
 *
 * MINYA (verified 2026-11-25; every unit below needs a source, and unverified ones are listed under "NOT SEEDED"):
 *  - 9 markaz under the governorate: Al-Adwa, Maghagha, Beni Mazar, Matai, Samalut, Minya, Abu Qurqas, Mallawi, Deir Mawas.
 *    Source: the Minya Governorate portal (minia.gov.eg, investment pages: "the governorate is divided into 9 markaz: ..." followed by
 *    "in addition to New Minya City") and the State Information Service (sis.gov.eg: 9 markaz, 9 cities, 61 rural local units).
 *    Samalut is ONE markaz. The East/West split ("Samalut East/Samalut West") appears only in statistical/electoral/police lists
 *    (CAPMAS tables, the 2025 House of Representatives constituencies), not as separate markaz; it is deliberately NOT used.
 *  - NEW MINYA CITY (المنيا الجديدة) = division type `city`, parent = Minya GOVERNORATE (NOT any markaz).
 *    Evidence for a city: the Minya Governorate portal lists "مدينة المنيا الجديدة" as a city of the governorate in ADDITION to the 9 markaz
 *    (so it is not part of Markaz Minya); the New Urban Communities Authority (newcities.gov.eg) records it as a second-generation new
 *    city established by Prime Minister decree 278 of 1986 and administered by its own NUCA city agency; the presidential decree 422/2022
 *    (Minya Ahlia University) names "مدينة المنيا الجديدة بمحافظة المنيا".
 *    Conflicting evidence (NOT treated as proof): CAPMAS statistical tables and its census geography list "قسم المنيا الجديدة"
 *    (a statistical/police-station unit, census code 2404); the 2025 constituency tables also use that name. A Qism is not a unit of the
 *    local administration (governorate, markaz, city, district/hayy, village) and no local-administration source classifying New Minya
 *    as a Qism was found, so it is seeded ONCE, as a city. A second record as a Qism would duplicate the same entity and is not created.
 *    REQUIRES CONFIRMATION with the Ministry of Local Development before any change.
 *  - NOT SEEDED (insufficient verification): Qism Awwal/Thani/Thalith Minya and Qism Mallawi (known only from CAPMAS statistical and
 *    police-station lists; no local-administration source classifies them as units); the cities that are simply the seats of the nine
 *    markaz (they are the markaz capitals, not separate selectable units; seeding them would force a duplicate level after the markaz);
 *    any hayy (none verified for Minya); shiyakha/neighborhoods; every village, ezba, kafr and nagaa; Samalut East/West; official codes.
 *
 * OTHER GOVERNORATES: only the 27 governorates (Arabic names from the Module 14 list; English names are conventional transliterations,
 * not verified official translations). Markaz/cities of the other 26 governorates are NOT seeded. NO official codes or identifiers are
 * included anywhere (none were verified).
 */
const names = (name: string, english: string) => [{ locale: 'ar', name }, { locale: 'en', name: english }];
const governorate = (name: string, english: string, children?: SeedUnit[]) => ({ name, type: 'governorate', translations: names(name, english), ...(children ? { children } : {}) });
const markaz = (name: string, english: string): SeedUnit => ({ name, type: 'markaz', translations: names(name, english) });
const city = (name: string, english: string): SeedUnit => ({ name, type: 'city', translations: names(name, english) });

/** Minya Governorate: its nine markaz and New Minya City (see the header for sources, the classification of New Minya and the exclusions). */
const MINYA_UNITS: SeedUnit[] = [
  markaz('العدوة', 'Al-Adwa'),
  markaz('مغاغة', 'Maghagha'),
  markaz('بني مزار', 'Beni Mazar'),
  markaz('مطاي', 'Matai'),
  markaz('سمالوط', 'Samalut'),
  markaz('المنيا', 'Minya'),
  markaz('أبو قرقاص', 'Abu Qurqas'),
  markaz('ملوي', 'Mallawi'),
  markaz('دير مواس', 'Deir Mawas'),
  city('المنيا الجديدة', 'New Minya'),
];

export const EGYPT_SEED: CountrySeedModule = {
  iso2: 'EG',
  country: {
    iso3: 'EGY',
    phoneCode: '+20',
    defaultLocale: 'ar',
    currencyCode: 'EGP',
    translations: [
      { locale: 'ar', name: 'مصر', nativeName: 'مصر' },
      { locale: 'en', name: 'Egypt', nativeName: 'مصر' },
    ],
    legacyCountryName: 'مصر',
  },
  scheme: { code: 'default', name: 'Egypt administrative divisions', version: '1' },
  divisionTypes: [
    { code: 'governorate', level: 1, isTerminal: false, translations: [{ locale: 'ar', name: 'محافظة', pluralName: 'محافظات' }, { locale: 'en', name: 'Governorate', pluralName: 'Governorates' }] },
    { code: 'markaz', level: 2, isTerminal: false, translations: [{ locale: 'ar', name: 'مركز', pluralName: 'مراكز' }, { locale: 'en', name: 'Markaz', pluralName: 'Markaz units' }] },
    { code: 'police_section', level: 2, isTerminal: false, translations: [{ locale: 'ar', name: 'قسم', pluralName: 'أقسام' }, { locale: 'en', name: 'Police Section', pluralName: 'Police Sections' }] },
    { code: 'city', level: 2, isTerminal: false, translations: [{ locale: 'ar', name: 'مدينة', pluralName: 'مدن' }, { locale: 'en', name: 'City', pluralName: 'Cities' }] },
    { code: 'district', level: 3, isTerminal: true, translations: [{ locale: 'ar', name: 'حي', pluralName: 'أحياء' }, { locale: 'en', name: 'District', pluralName: 'Districts' }] },
  ],
  rules: [
    { parent: 'governorate', child: 'markaz' },
    { parent: 'governorate', child: 'police_section' },
    { parent: 'governorate', child: 'city' },
    { parent: 'markaz', child: 'city' },
    { parent: 'police_section', child: 'district' },
    { parent: 'city', child: 'district' },
  ],
  units: [
    governorate('القاهرة', 'Cairo'),
    governorate('الإسكندرية', 'Alexandria'),
    governorate('بورسعيد', 'Port Said'),
    governorate('السويس', 'Suez'),
    governorate('دمياط', 'Damietta'),
    governorate('الدقهلية', 'Dakahlia'),
    governorate('الشرقية', 'Sharqia'),
    governorate('القليوبية', 'Qalyubia'),
    governorate('كفر الشيخ', 'Kafr El Sheikh'),
    governorate('الغربية', 'Gharbia'),
    governorate('المنوفية', 'Monufia'),
    governorate('البحيرة', 'Beheira'),
    governorate('الإسماعيلية', 'Ismailia'),
    governorate('الجيزة', 'Giza'),
    governorate('بني سويف', 'Beni Suef'),
    governorate('الفيوم', 'Faiyum'),
    governorate('المنيا', 'Minya', MINYA_UNITS),
    governorate('أسيوط', 'Asyut'),
    governorate('سوهاج', 'Sohag'),
    governorate('قنا', 'Qena'),
    governorate('أسوان', 'Aswan'),
    governorate('الأقصر', 'Luxor'),
    governorate('البحر الأحمر', 'Red Sea'),
    governorate('الوادي الجديد', 'New Valley'),
    governorate('مطروح', 'Matrouh'),
    governorate('شمال سيناء', 'North Sinai'),
    governorate('جنوب سيناء', 'South Sinai'),
  ],
};

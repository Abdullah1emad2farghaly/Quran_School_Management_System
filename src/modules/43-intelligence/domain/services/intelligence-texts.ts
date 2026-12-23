import type { Language } from '../contracts/intelligence-result';
import type { EntityType, Metric } from '../value-objects/intelligence-metrics';

/** Fixed bilingual texts of the answers (labels, methodology and template sentences). No number is ever written here: numbers are inserted from the engine's results. */
type T = { readonly ar: string; readonly en: string };
const pick = (t: T, lang: Language): string => t[lang];
const fill = (text: string, values: Readonly<Record<string, string | number>>): string => text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? `{${k}}`));

const METRIC: Record<Metric, T> = {
  MEMORIZATION_SCORE: { ar: 'متوسط درجة الحفظ', en: 'Memorization score average' },
  REVISION_SCORE: { ar: 'متوسط درجة المراجعة', en: 'Revision score average' },
  PERFORMANCE_SCORE: { ar: 'متوسط درجة الأداء', en: 'Performance score average' },
  TAJWEED_SCORE: { ar: 'متوسط درجة التجويد', en: 'Tajweed score average' },
  ATTENDANCE_RATE: { ar: 'نسبة الحضور', en: 'Attendance rate' },
};
const TEACHER_ATTENDANCE: T = { ar: 'نسبة حضور المعلم', en: 'Teacher attendance rate' };
const ENTITY: Record<EntityType, T> = {
  STUDENT: { ar: 'طالب', en: 'Student' },
  GROUP: { ar: 'حلقة', en: 'Group' },
  TEACHER: { ar: 'معلم', en: 'Teacher' },
  SCHOOL: { ar: 'مدرسة', en: 'School' },
};
const ENTITY_PLURAL: Record<EntityType, T> = {
  STUDENT: { ar: 'الطلاب', en: 'students' },
  GROUP: { ar: 'الحلقات', en: 'groups' },
  TEACHER: { ar: 'المعلمين', en: 'teachers' },
  SCHOOL: { ar: 'المدارس', en: 'schools' },
};

export const metricLabel = (m: Metric, lang: Language, entity?: EntityType): string => (m === 'ATTENDANCE_RATE' && entity === 'TEACHER' ? pick(TEACHER_ATTENDANCE, lang) : pick(METRIC[m], lang));
export const entityLabel = (e: EntityType, lang: Language): string => pick(ENTITY[e], lang);
export const entityPlural = (e: EntityType, lang: Language): string => pick(ENTITY_PLURAL[e], lang);

const L = {
  rank: { ar: 'الترتيب', en: 'Rank' },
  name: { ar: 'الاسم', en: 'Name' },
  school: { ar: 'المدرسة', en: 'School' },
  group: { ar: 'الحلقة', en: 'Group' },
  records: { ar: 'عدد السجلات', en: 'Records' },
  value: { ar: 'القيمة', en: 'Value' },
  month: { ar: 'الشهر', en: 'Month' },
  metric: { ar: 'المؤشر', en: 'Metric' },
  current: { ar: 'الفترة الحالية', en: 'Current period' },
  previous: { ar: 'فترة المقارنة', en: 'Comparison period' },
  present: { ar: 'حاضر', en: 'Present' },
  absent: { ar: 'غائب', en: 'Absent' },
  schools: { ar: 'عدد المدارس النشطة', en: 'Active schools' },
  groups: { ar: 'عدد الحلقات النشطة', en: 'Active groups' },
  students: { ar: 'عدد الطلاب النشطين', en: 'Active students' },
  teachers: { ar: 'عدد المعلمين', en: 'Teachers' },
  evaluations: { ar: 'عدد التقييمات', en: 'Evaluations' },
  attendanceRecords: { ar: 'عدد سجلات حضور الطلاب', en: 'Student attendance records' },
  breakdown: { ar: 'التفصيل', en: 'Breakdown' },
  scoresChart: { ar: 'متوسطات التقييم حسب الفئة', en: 'Evaluation averages by category' },
  attendanceChart: { ar: 'حضور الطلاب', en: 'Student attendance' },
  trendChart: { ar: 'الاتجاه الشهري', en: 'Monthly trend' },
  rankingTable: { ar: 'الترتيب', en: 'Ranking' },
  comparisonTable: { ar: 'المقارنة', en: 'Comparison' },
} as const satisfies Record<string, T>;
export type LabelKey = keyof typeof L;
export const label = (k: LabelKey, lang: Language): string => pick(L[k], lang);

/** Methodology sentences (shown in `methodology.calculation`). */
const M = {
  score: {
    ar: 'المتوسط الحسابي لكل درجات فئة «{category}» المسجلة في الفترة (كل درجة من 10)، محسوبًا من المجموع الدقيق لكل الدرجات وليس متوسط متوسطات، مقرّبًا لرقمين عشريين.',
    en: 'The arithmetic mean of every stored “{category}” score in the period (each out of 10), computed from the exact sum of all the scores, never an average of averages, rounded to two decimals.',
  },
  attendance: {
    ar: 'نسبة الحضور = عدد سجلات «حاضر» ÷ (حاضر + غائب) × 100 من سجلات الحضور المسجلة في الفترة.',
    en: 'Attendance rate = PRESENT records ÷ (PRESENT + ABSENT) × 100, from the attendance records stored in the period.',
  },
  teacherAttendance: {
    ar: 'نسبة حضور المعلم لجلساته (سجلات حضور المعلم نفسه)، وهي مؤشر قابل للقياس وليست حكمًا على جودة التدريس.',
    en: 'The Teacher’s attendance of their own sessions (the Teacher’s own attendance records): a measurable indicator, not a judgement of teaching quality.',
  },
  ranking: {
    ar: 'يُرتَّب {entities} حسب {metric} ({direction})؛ القيم المتساوية تأخذ نفس الترتيب. يدخل الترتيب من لديه {minRecords} سجل على الأقل.',
    en: '{entities} are ranked by {metric} ({direction}); equal values share a rank. Only those with at least {minRecords} record(s) are ranked.',
  },
  comparison: {
    ar: 'تُقارن الفترة بفترة مقارنة محسوبة: نفس الأيام من الشهر السابق للفترات الشهرية، وإلا فترة بنفس الطول تنتهي قبل بدايتها بيوم.',
    en: 'The period is compared with a derived window: the same days of the previous month for monthly periods, otherwise a window of the same length ending the day before it starts.',
  },
  counts: {
    ar: 'الأعداد هي الحالة الحالية (نشط الآن) وليست خاصة بالفترة.',
    en: 'Counts are the current state (active now), not figures of the period.',
  },
  trend: {
    ar: 'قيمة كل شهر تقويمي محسوبة بنفس الطريقة؛ الشهر الحالي جزئي حتى اليوم.',
    en: 'Each calendar month is computed the same way; the current month is partial up to today.',
  },
} as const satisfies Record<string, T>;
export const method = (k: keyof typeof M, lang: Language, values: Readonly<Record<string, string | number>> = {}): string => fill(pick(M[k], lang), values);

const LIM = {
  noOverall: {
    ar: 'لا توجد درجة إجمالية: كل فئة تقييم مستقلة ولم تُعتمد أي أوزان لدمجها.',
    en: 'There is no overall score: each evaluation category is independent and no weights to combine them were approved.',
  },
  multiGroup: {
    ar: 'الطالب الذي انتقل بين الحلقات تُجمع سجلاته في كل الحلقات في الفترة.',
    en: 'A student who changed groups has their records of every group in the period added together.',
  },
  groupOfRecord: {
    ar: 'الحلقة والمدرسة هي حلقة ومدرسة السجل وقت تسجيله.',
    en: 'The group and school are those of each record at the time it was recorded.',
  },
  teacherNotQuality: {
    ar: 'ترتيب المعلمين بحضورهم فقط؛ ربط درجات الطلاب بالمعلم غير متاح بعد في البيانات بشكل موثوق، فلا يُستخدم.',
    en: 'Teachers are ranked by their own attendance only; reliably attributing student scores to a teacher is not available in the data yet, so it is not used.',
  },
  noComparison: {
    ar: 'الفترة «عبر الزمن» ليس لها فترة مقارنة.',
    en: 'An ACROSS_TIME period has no comparison window.',
  },
  noData: {
    ar: 'لا توجد سجلات كافية في هذه الفترة داخل نطاقك لإكمال التحليل بشكل موثوق.',
    en: 'There are not enough records in this period within your scope to complete the analysis reliably.',
  },
  partialMonth: {
    ar: 'الشهر الحالي غير مكتمل.',
    en: 'The current month is not complete.',
  },
  noRules: {
    ar: 'لا توجد قواعد تنبيه مفعّلة؛ تظهر الملاحظات فقط ولا يُصنَّف أي شيء كمشكلة.',
    en: 'No alert rule is enabled: only observations are shown and nothing is classified as a problem.',
  },
  observationsNotProblems: {
    ar: 'الملاحظات تغيّرات فعلية مرتبة حسب الحجم، وليست تنبيهات أو مشكلات.',
    en: 'Observations are actual changes ordered by size; they are not alerts or problems.',
  },
} as const satisfies Record<string, T>;
export type LimitationKey = keyof typeof LIM;
export const limitation = (k: LimitationKey, lang: Language): string => pick(LIM[k], lang);

const S = {
  rankingTop: { ar: 'الأعلى في {metric} هو {name} بقيمة {value} من {records} سجل.', en: 'The highest {metric} is {name} with {value} from {records} record(s).' },
  rankingBottom: { ar: 'الأقل في {metric} هو {name} بقيمة {value} من {records} سجل.', en: 'The lowest {metric} is {name} with {value} from {records} record(s).' },
  rankingNone: { ar: 'لا توجد بيانات كافية لترتيب {entities} حسب {metric} في هذه الفترة.', en: 'There is not enough data to rank {entities} by {metric} in this period.' },
  criterion: {
    ar: 'كلمة «الأفضل» تحتاج معيارًا. اختر مؤشرًا لترتيب {entities}: {metrics}.',
    en: '“Best” needs a criterion. Choose a metric to rank {entities}: {metrics}.',
  },
  overview: {
    ar: 'في هذه الفترة: {evaluations} تقييم و{attendance} سجل حضور طلاب، ونسبة حضور الطلاب {rate}.',
    en: 'In this period: {evaluations} evaluation(s) and {attendance} student attendance record(s); student attendance rate {rate}.',
  },
  overviewNone: { ar: 'لا توجد تقييمات أو سجلات حضور في هذه الفترة داخل نطاقك.', en: 'There are no evaluations or attendance records in this period within your scope.' },
  comparison: { ar: 'مقارنة {count} من {entities} في كل المؤشرات المتاحة.', en: 'Comparison of {count} {entities} on every available metric.' },
  trend: { ar: '{metric} على مدى {months} شهر: من {first} إلى {last}.', en: '{metric} over {months} month(s): from {first} to {last}.' },
  trendNone: { ar: 'لا توجد بيانات كافية لعرض اتجاه {metric}.', en: 'There is not enough data to show a {metric} trend.' },
  insights: { ar: '{alerts} تنبيه حسب القواعد المعتمدة و{observations} ملاحظة.', en: '{alerts} rule-based alert(s) and {observations} observation(s).' },
  catalog: { ar: 'هذه التحليلات المتاحة لدورك الحالي.', en: 'These are the analyses available to your current role.' },
  na: { ar: 'غير متاح', en: 'n/a' },
  asc: { ar: 'من الأقل للأعلى', en: 'lowest first' },
  desc: { ar: 'من الأعلى للأقل', en: 'highest first' },
} as const satisfies Record<string, T>;
export const sentence = (k: keyof typeof S, lang: Language, values: Readonly<Record<string, string | number>> = {}): string => fill(pick(S[k], lang), values);

const CATEGORY_NAME: Record<string, T> = {
  MEMORIZATION: { ar: 'الحفظ', en: 'Memorization' },
  REVISION: { ar: 'المراجعة', en: 'Revision' },
  PERFORMANCE: { ar: 'الأداء', en: 'Performance' },
  TAJWEED: { ar: 'التجويد', en: 'Tajweed' },
};
export const categoryName = (c: string, lang: Language): string => (CATEGORY_NAME[c] ? pick(CATEGORY_NAME[c]!, lang) : c);

/** Formats a value with its unit for template sentences. */
export const formatValue = (value: number | null, unit: 'POINTS' | 'PERCENT' | 'COUNT', lang: Language): string => {
  if (value === null) return sentence('na', lang);
  if (unit === 'PERCENT') return `${value}%`;
  if (unit === 'POINTS') return lang === 'ar' ? `${value} من 10` : `${value}/10`;
  return String(value);
};

/** Insight titles and explanations (numbers inserted from the engine). */
const I = {
  observationUp: { ar: 'ارتفاع في {metric}: {name}', en: '{metric} rose: {name}' },
  observationDown: { ar: 'انخفاض في {metric}: {name}', en: '{metric} fell: {name}' },
  observationText: {
    ar: '{metric} كان {before} في فترة المقارنة وأصبح {after} في الفترة الحالية (تغيّر {change}). عدد السجلات: {recordsBefore} ثم {recordsAfter}.',
    en: '{metric} was {before} in the comparison period and is {after} in the current period (change {change}). Records: {recordsBefore} then {recordsAfter}.',
  },
  EVALUATION_DECLINE: { ar: 'تراجع في {metric}: {name}', en: 'Decline in {metric}: {name}' },
  EVALUATION_IMPROVEMENT: { ar: 'تحسّن في {metric}: {name}', en: 'Improvement in {metric}: {name}' },
  evaluationRuleText: {
    ar: '{metric} تغيّر من {before} إلى {after} ({change})، وقاعدة التنبيه المعتمدة تشترط تغيّرًا لا يقل عن {threshold} نقطة مع {minScores} درجة على الأقل في كل فترة.',
    en: '{metric} changed from {before} to {after} ({change}); the configured alert rule requires a change of at least {threshold} point(s) with at least {minScores} score(s) in each period.',
  },
  HIGH_ABSENCE_RATE: { ar: 'نسبة غياب مرتفعة: {name}', en: 'High absence rate: {name}' },
  absenceRateText: {
    ar: 'نسبة الغياب {rate} من {records} سجل حضور، وقاعدة التنبيه المعتمدة تبدأ من {threshold} مع {minRecords} سجل على الأقل.',
    en: 'The absence rate is {rate} from {records} attendance record(s); the configured alert rule starts at {threshold} with at least {minRecords} record(s).',
  },
  ABSENCES_IN_PERIOD: { ar: 'غياب متكرر في الفترة: {name}', en: 'Absences in the period: {name}' },
  absencesText: {
    ar: '{absences} سجل غياب في الفترة، وقاعدة التنبيه المعتمدة تبدأ من {threshold} (عدد في الفترة وليس غيابًا متتاليًا).',
    en: '{absences} absence record(s) in the period; the configured alert rule starts at {threshold} (a count in the period, not consecutive absences).',
  },
  ATTENDED_WITHOUT_EVALUATION: { ar: 'حضر بدون تقييم: {name}', en: 'Attended without evaluation: {name}' },
  attendedText: {
    ar: 'حضر {present} جلسة في آخر {days} يوم ولم يُسجَّل له أي تقييم في نفس المدة.',
    en: 'Attended {present} session(s) in the last {days} day(s) with no evaluation recorded in the same days.',
  },
  absenceRate: { ar: 'نسبة الغياب', en: 'Absence rate' },
  absences: { ar: 'عدد الغياب', en: 'Absences' },
  presentCount: { ar: 'عدد مرات الحضور', en: 'Sessions attended' },
} as const satisfies Record<string, T>;
export const insightText = (k: keyof typeof I, lang: Language, values: Readonly<Record<string, string | number>> = {}): string => fill(pick(I[k], lang), values);

/** Phase 2: the assistant's fixed sentences for answers that are not an analysis (never a figure). */
const A = {
  CLARIFICATION_NEEDED: { ar: 'ممكن توضّح سؤالك أكتر؟ مثلًا: أي مؤشر (الحفظ، المراجعة، الأداء، التجويد، الحضور) وأي فترة؟', en: 'Could you clarify your question? For example: which metric (memorization, revision, performance, tajweed, attendance) and which period?' },
  UNSUPPORTED: { ar: 'السؤال ده خارج تحليلات النظام. أقدر أساعدك في ترتيب الطلاب أو الحلقات، والمقارنات، والاتجاهات، ونسب الحضور، ومتوسطات التقييم.', en: 'This question is outside the system analytics. I can help with rankings of students or groups, comparisons, trends, attendance rates and evaluation averages.' },
  REFERENCE_NOT_FOUND: { ar: 'مش قادر أحدد مين المقصود. اكتب الاسم زي ما ظهر في إجابة سابقة، أو اطلب القايمة الأول (مثلًا: «ورّيني الحلقات»).', en: 'I could not tell which one you mean. Use the name as it appeared in an earlier answer, or ask for the list first (for example: “show me the groups”).' },
  ACCESS_DENIED: { ar: 'البيانات دي خارج نطاق صلاحياتك الحالية.', en: 'This data is outside your current access.' },
  INVALID_REQUEST: { ar: 'الطلب ده مش متاح بالشكل ده. جرّب مؤشر أو نوع تاني (مثلًا المعلم له نسبة الحضور بس).', en: 'That request is not available in this form. Try another metric or type (for example, a teacher only has an attendance rate).' },
  AI_UNAVAILABLE: { ar: 'المساعد الذكي غير متاح حاليًا. التحليلات نفسها شغالة من صفحة التحليلات.', en: 'The AI assistant is not available right now. The analytics themselves still work from the analytics page.' },
  AI_TIMEOUT: { ar: 'المساعد الذكي اتأخر في الرد. حاول تاني بعد شوية.', en: 'The AI assistant took too long to answer. Please try again shortly.' },
  AI_BUSY: { ar: 'المساعد الذكي مشغول حاليًا بطلبات تانية. حاول تاني بعد شوية.', en: 'The AI assistant is busy with other requests. Please try again shortly.' },
  AI_INVALID_OUTPUT: { ar: 'مقدرتش أفهم السؤال بشكل موثوق. جرّب تصيغه بطريقة أبسط.', en: 'I could not interpret the question reliably. Please try a simpler wording.' },
  catalog: { ar: 'تقدر تسأل عن: {entities}. المؤشرات المتاحة: {metrics}.', en: 'You can ask about: {entities}. Available metrics: {metrics}.' },
} as const satisfies Record<string, T>;
export type AssistantTextKey = keyof typeof A;
export const assistantText = (k: AssistantTextKey, lang: Language, values: Readonly<Record<string, string | number>> = {}): string => fill(pick(A[k], lang), values);

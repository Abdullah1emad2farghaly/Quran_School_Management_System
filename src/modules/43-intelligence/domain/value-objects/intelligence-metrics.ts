/**
 * QSMS Intelligence (Module 43, Phase 1, owner decisions of 2026-12-23): the ENTITIES that can be analysed and the METRICS that exist for them. Every metric is computed from
 * stored QSMS records; nothing here is a weight, a threshold or a combined score (none was approved: "Do not invent a universal weighted scoring formula").
 *
 *  - MEMORIZATION_SCORE / REVISION_SCORE / PERFORMANCE_SCORE / TAJWEED_SCORE: the arithmetic mean of the stored Module 29 evaluation scores of that category (each out of 10),
 *    computed from the exact integer sum of all the scores (never an average of averages); `records` = how many scores.
 *  - ATTENDANCE_RATE: present / (present + absent) × 100 of the stored Module 26 attendance records. For STUDENT, GROUP and SCHOOL it is the STUDENTS' attendance; for TEACHER it
 *    is the Teacher's OWN session attendance (a measurable indicator, never a judgement of teaching quality); `records` = how many attendance records.
 */
export const INTELLIGENCE_ROLES = ['ORGANIZATION_MANAGER', 'SCHOOL_MANAGER', 'TEACHER'] as const;
export type IntelligenceRole = (typeof INTELLIGENCE_ROLES)[number];
export const isIntelligenceRole = (v: unknown): v is IntelligenceRole => typeof v === 'string' && (INTELLIGENCE_ROLES as readonly string[]).includes(v);

export const ENTITY_TYPES = ['STUDENT', 'GROUP', 'TEACHER', 'SCHOOL'] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];
export const isEntityType = (v: unknown): v is EntityType => typeof v === 'string' && (ENTITY_TYPES as readonly string[]).includes(v);

export const SCORE_METRICS = ['MEMORIZATION_SCORE', 'REVISION_SCORE', 'PERFORMANCE_SCORE', 'TAJWEED_SCORE'] as const;
export type ScoreMetric = (typeof SCORE_METRICS)[number];
export const METRICS = [...SCORE_METRICS, 'ATTENDANCE_RATE'] as const;
export type Metric = (typeof METRICS)[number];
export const isMetric = (v: unknown): v is Metric => typeof v === 'string' && (METRICS as readonly string[]).includes(v);
export const isScoreMetric = (m: Metric): m is ScoreMetric => (SCORE_METRICS as readonly string[]).includes(m);

/** The Module 29 evaluation category of each score metric. */
export const CATEGORY_OF: Readonly<Record<ScoreMetric, 'MEMORIZATION' | 'REVISION' | 'PERFORMANCE' | 'TAJWEED'>> = {
  MEMORIZATION_SCORE: 'MEMORIZATION',
  REVISION_SCORE: 'REVISION',
  PERFORMANCE_SCORE: 'PERFORMANCE',
  TAJWEED_SCORE: 'TAJWEED',
};
export const METRIC_OF_CATEGORY: Readonly<Record<'MEMORIZATION' | 'REVISION' | 'PERFORMANCE' | 'TAJWEED', ScoreMetric>> = {
  MEMORIZATION: 'MEMORIZATION_SCORE',
  REVISION: 'REVISION_SCORE',
  PERFORMANCE: 'PERFORMANCE_SCORE',
  TAJWEED: 'TAJWEED_SCORE',
};

export type MetricUnit = 'POINTS' | 'PERCENT' | 'COUNT';
export const UNIT_OF = (m: Metric): MetricUnit => (m === 'ATTENDANCE_RATE' ? 'PERCENT' : 'POINTS');
/** Each evaluation category is scored out of 10 (Module 29). */
export const SCORE_MAX = 10;

/**
 * Which entities each role may analyse (always inside the role's Module 37 reporting scope):
 *  - Organization Manager: schools, groups, students and teachers of the ACTIVE organization (drill-down organization → school → group → student);
 *  - School Manager: groups, students and teachers of the ACTIVE school;
 *  - Teacher: their current groups and those groups' students. Never other teachers.
 */
export const ENTITIES_OF_ROLE: Readonly<Record<IntelligenceRole, readonly EntityType[]>> = {
  ORGANIZATION_MANAGER: ['SCHOOL', 'GROUP', 'STUDENT', 'TEACHER'],
  SCHOOL_MANAGER: ['GROUP', 'STUDENT', 'TEACHER'],
  TEACHER: ['GROUP', 'STUDENT'],
};

/** Which metrics exist for each entity. A Teacher has no evaluation scores of their own: evaluations belong to students. */
export const METRICS_OF_ENTITY: Readonly<Record<EntityType, readonly Metric[]>> = {
  STUDENT: METRICS,
  GROUP: METRICS,
  SCHOOL: METRICS,
  TEACHER: ['ATTENDANCE_RATE'],
};

export const isMetricOf = (entity: EntityType, metric: Metric): boolean => METRICS_OF_ENTITY[entity].includes(metric);

/** Rounds half up to two decimals (the reports' rule). */
export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

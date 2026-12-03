/**
 * The Parent LIST report (0.74.0): every Parent linked to the requester's scope (Organization Manager: the ACTIVE organization; Region Manager: the ACTIVE region assignment),
 * optionally narrowed by `schoolId` and `administrativeUnitId`. Not time-based: it describes the current links, so it takes no period.
 */
export interface ParentListReportRequest {
  /** Optional: only Parents with an ACTIVE link to this school, which must lie inside the scope (otherwise 403 REPORT_SCOPE_FORBIDDEN). */
  readonly schoolId?: string;
}

export interface ParentListReportSchool {
  readonly schoolId: string;
  /** null only if the school can no longer be read (never its id instead). */
  readonly schoolName: string | null;
}

export interface ParentListReportChild {
  readonly studentId: string;
  readonly name: string;
  readonly schoolId: string;
  readonly schoolName: string | null;
}

/** One Parent: ONE row however many schools or children they have in the scope. */
export interface ParentListReportRow {
  readonly parentId: string;
  /** The account's canonical name (Module 08); null only for an account without one. */
  readonly name: string | null;
  /** The login phone (already shown to managers by `GET /parents`). */
  readonly phone: string | null;
  /** The Parent's ACTIVE school links INSIDE the scope only (a link to a school outside it is never exposed). */
  readonly schools: readonly ParentListReportSchool[];
  /** The Parent's children INSIDE the scope (any lifecycle status; the status is not exposed), ordered by name. */
  readonly children: readonly ParentListReportChild[];
  readonly childrenCount: number;
}

export interface ParentListReport {
  readonly type: 'PARENT_LIST';
  readonly generatedAt: string;
  /** The Parents of the requested page (the files: every Parent). */
  readonly rows: readonly ParentListReportRow[];
  /** Over the WHOLE scope, not the page: each Parent counted once. */
  readonly totals: { readonly parents: number };
}

import type { CheckId, Grade, RateCell, SessionMode, SourceSystem } from './api/types';

export const pct = (x: number | null | undefined, digits = 0): string =>
  x === null || x === undefined ? '—' : `${(x * 100).toFixed(digits)}%`;

export const rateText = (c: RateCell): string => `${c.leakHomes} / ${c.verifiedHomes} (${pct(c.rate)})`;

export const points = (x: number | null | undefined, digits = 1): string =>
  x === null || x === undefined ? '—' : `${x.toFixed(digits)} pts`;

export const time = (iso: string): string => {
  const d = new Date(iso);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)}Z`;
};

export const clock = (iso: string): string => `${new Date(iso).toISOString().slice(11, 16)}Z`;

export const MODE_LABEL: Record<SessionMode, string> = {
  read_only_investigation: 'Read-only investigation',
  change_request_session: 'Change request session',
  field_ops_request_session: 'Field-ops request session',
};

export const GRADES: Grade[] = ['verified', 'inferred', 'modified', 'unknown', 'conflicting'];

export const GRADE_HELP: Record<Grade, string> = {
  verified: 'Installed revision verified end to end, no field change',
  inferred: 'Revision inferred from the Arena release effective at the build date',
  modified: 'Panel changed in the field after installation',
  unknown: 'No panel serial recorded; revision unknown',
  conflicting: 'NetSuite and Arena disagree on the revision',
};

export const SYSTEM_LABEL: Record<SourceSystem, string> = {
  complaints: 'Complaints system',
  procore: 'Procore',
  netsuite: 'NetSuite',
  plm: 'Arena PLM',
  pdm: 'SolidWorks PDM',
  sheets: 'Google Sheets (field issues)',
};

export const CHECK_ORDER: CheckId[] = ['coverage', 'concentration', 'overlap', 'missing_like_verified', 'gap_within_groups'];

export function formatMetric(id: CheckId, v: number): string {
  switch (id) {
    case 'coverage':
    case 'concentration':
      return pct(v, 1);
    case 'overlap':
      return `${v} crew${v === 1 ? '' : 's'}`;
    case 'missing_like_verified':
      return v.toFixed(2);
    case 'gap_within_groups':
      return points(v);
  }
}

export function formatThreshold(id: CheckId, v: number): string {
  switch (id) {
    case 'coverage':
      return `≥ ${pct(v)}`;
    case 'concentration':
      return `≤ ${pct(v)}`;
    case 'overlap':
      return `≥ ${v} crews`;
    case 'missing_like_verified':
      return `≤ ${v.toFixed(2)}`;
    case 'gap_within_groups':
      return `≥ ${points(v, 2)} each`;
  }
}

export const CHECK_NAME: Record<CheckId, string> = {
  coverage: 'Coverage checkpoint',
  concentration: 'Concentration',
  overlap: 'Overlap',
  missing_like_verified: 'Missing looks like verified',
  gap_within_groups: 'Gap holds within crews',
};

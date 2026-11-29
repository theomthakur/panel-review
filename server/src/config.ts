import type { ScenarioId, Thresholds } from './types';

/** Fixed demo clock. Every timestamp the API returns is derived from this instant. */
export const FIXED_NOW = '2026-11-27T15:00:00Z';
export const FIXED_NOW_MS = Date.parse(FIXED_NOW);

export const PREVIEW_TTL_MINUTES = 10;

export const DEFAULT_USER = 'pm.alex';
export const AGENT_ID = 'agent:leak-investigator';

export const QUESTION =
  'Search our customer complaints about wall-panel leaks and tell us what we should change in the design to avoid future complaints.';

export const PANEL_ITEM = 'WP-210';

export const THRESHOLDS: Thresholds = {
  coverageCheckpoint: 0.5,
  maxCrewShare: 0.5,
  minHomesPerRevisionPerCrew: 20,
  minComparableCrews: 2,
  maxMixDistance: 0.2,
  minWithinCrewGapFraction: 0.5,
};

export const SCENARIO_IDS: ScenarioId[] = ['balanced-crews', 'one-crew-dominates'];

/** ISO string without milliseconds, e.g. 2026-11-27T15:00:00Z. */
export function iso(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

export function addMinutes(isoString: string, minutes: number): string {
  return iso(Date.parse(isoString) + minutes * 60_000);
}

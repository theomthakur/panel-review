import type { SourceFreshness, SourceSystem } from '../types';
import { FIXED_NOW_MS } from '../config';

/** Fixture: when each source system's own data was current, and its freshness target. */
export const SOURCE_FIXTURES: { sourceSystem: SourceSystem; label: string; lastSyncedAt: string; freshnessTargetMinutes: number }[] = [
  { sourceSystem: 'complaints', label: 'Complaints system', lastSyncedAt: '2026-11-27T14:40:00Z', freshnessTargetMinutes: 60 },
  { sourceSystem: 'procore', label: 'Procore', lastSyncedAt: '2026-11-27T14:45:00Z', freshnessTargetMinutes: 60 },
  { sourceSystem: 'netsuite', label: 'NetSuite', lastSyncedAt: '2026-11-27T14:30:00Z', freshnessTargetMinutes: 60 },
  { sourceSystem: 'plm', label: 'Arena PLM', lastSyncedAt: '2026-11-27T14:20:00Z', freshnessTargetMinutes: 60 },
  { sourceSystem: 'pdm', label: 'SolidWorks PDM', lastSyncedAt: '2026-11-27T14:25:00Z', freshnessTargetMinutes: 60 },
  { sourceSystem: 'sheets', label: 'Field-issue Sheet', lastSyncedAt: '2026-11-27T12:10:00Z', freshnessTargetMinutes: 60 },
];

/** Source freshness relative to the fixed demo clock. stale = behind its target. */
export const SOURCE_FRESHNESS: SourceFreshness[] = SOURCE_FIXTURES.map((s) => ({
  ...s,
  stale: FIXED_NOW_MS - Date.parse(s.lastSyncedAt) > s.freshnessTargetMinutes * 60_000,
}));

// Evidence version: a short fingerprint of everything a decision rests on.
// A preview records the version it was made on; confirming on a different version
// is refused with "review a fresh preview".

import { createHash } from 'node:crypto';
import type { ScenarioId } from '../types';
import { freshnessFor, snapshotFingerprint } from '../sources/ingest';
import { state } from '../state';
import type { ServingResult } from './investigation';

export function evidenceVersionOf(scenarioId: ScenarioId, s: ServingResult): string {
  const material = {
    scenarioId,
    sync: state.evidenceSync[scenarioId] ?? 0, // bumped by a (simulated) new source sync
    headline: s.headline,
    crews: s.crews,
    coverage: s.coverage,
    checks: s.checks.map((c) => [c.id, c.status, c.effect, c.metric]),
    decision: s.decision,
    sources: freshnessFor(scenarioId).map((x) => [x.sourceSystem, x.lastSyncedAt, x.stale]),
    snapshots: snapshotFingerprint(scenarioId), // a restored or removed record changes the version
  };
  return `ev-${createHash('sha256').update(JSON.stringify(material)).digest('hex').slice(0, 8)}`;
}

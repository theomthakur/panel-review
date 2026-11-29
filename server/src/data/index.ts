// The core layer now comes from ingestion: sources are pulled into raw staging and
// joined into the redacted core (see ../sources/ingest.ts).
import type { ScenarioId, ScenarioSummary } from '../types';
import { SCENARIO_SPECS } from './raw';
export { getCore } from '../sources/ingest';

export function isScenarioId(id: string): id is ScenarioId {
  return SCENARIO_SPECS.some((s) => s.id === id);
}


export function listScenarios(): ScenarioSummary[] {
  return SCENARIO_SPECS.map((s) => ({ id: s.id, name: s.name, description: s.description }));
}

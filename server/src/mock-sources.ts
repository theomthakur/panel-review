// Local mock of the six source-system APIs (synthetic fixtures, no real data).
//   GET  /complaints/:scenario   Complaints system
//   GET  /procore/:scenario      Procore: projects, installs, change events
//   GET  /netsuite/:scenario     NetSuite: assembly builds
//   GET  /plm/:scenario          Arena PLM: released revisions, parts lists, change orders + NetSuite<->Arena xref
//   GET  /pdm/:scenario          SolidWorks PDM: drawing file versions + links to Arena releases
//   GET  /sheets/:scenario       Google Sheets: field-issue rows
// Demo controls (used by the app's Sources page through its API):
//   POST /admin/records          { system, scenarioId, recordId, removed }
//   POST /admin/outage           { system, down }
//   POST /admin/cases            { caseId, active }   design-trace demo cases
//   GET  /admin/state            POST /admin/reset

import express, { type Request, type Response } from 'express';
import { listenWithRetry } from './listen';
import type { ScenarioId, SourceSystem } from './types';
import { SCENARIO_SPECS } from './data/raw';
import { DEMO_CASE_IDS, SOURCE_SYSTEMS, SourceUnavailableError, mockState, readSource, resetMock, setCase, setOutage, setRecordRemoved } from './sources/fixture-sources';

const isScenario = (s: string): s is ScenarioId => SCENARIO_SPECS.some((x) => x.id === s);
const isSystem = (s: unknown): s is SourceSystem => typeof s === 'string' && (SOURCE_SYSTEMS as string[]).includes(s);

export function createMockSourcesApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.post('/admin/records', (req, res) => {
    const { system, scenarioId, recordId, removed } = req.body ?? {};
    if (!isSystem(system) || !isScenario(scenarioId) || typeof recordId !== 'string' || typeof removed !== 'boolean') {
      return res.status(400).json({ error: 'bad_request' });
    }
    setRecordRemoved(scenarioId, system, recordId, removed);
    return res.json(mockState());
  });

  app.post('/admin/outage', (req, res) => {
    const { system, down } = req.body ?? {};
    if (!isSystem(system) || typeof down !== 'boolean') return res.status(400).json({ error: 'bad_request' });
    setOutage(system, down);
    return res.json(mockState());
  });

  app.post('/admin/cases', (req, res) => {
    const { caseId, active } = req.body ?? {};
    if (!(DEMO_CASE_IDS as string[]).includes(caseId) || typeof active !== 'boolean') return res.status(400).json({ error: 'bad_request' });
    setCase(caseId, active);
    return res.json(mockState());
  });

  app.get('/admin/state', (_req, res) => res.json(mockState()));
  app.post('/admin/reset', (_req, res) => {
    resetMock();
    res.json(mockState());
  });
  // Registered last so /admin/* is never mistaken for a source system.
  app.get('/:system/:scenario', (req: Request, res: Response) => {
    const { system, scenario } = req.params;
    if (!isSystem(system) || !isScenario(scenario)) return res.status(404).json({ error: 'not_found' });
    try {
      return res.json(readSource(system, scenario));
    } catch (e) {
      if (e instanceof SourceUnavailableError) return res.status(e.status).json({ error: 'unavailable', message: e.message });
      throw e;
    }
  });

  return app;
}

// Run directly: `tsx src/mock-sources.ts` (port MOCK_PORT, default 3002).
if (process.argv[1] && /mock-sources\.ts$/.test(process.argv[1])) {
  const port = Number(process.env.MOCK_PORT ?? 3002);
  listenWithRetry(createMockSourcesApp(), port, () => console.log(`Mock source systems (synthetic) on http://localhost:${port}`));
}

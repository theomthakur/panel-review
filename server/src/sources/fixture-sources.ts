// The six source systems as the outside world would expose them, backed by the
// existing deterministic fixtures (generateRaw). Each system serves only its own
// records; the app has to join them (complaint -> Procore home/install -> NetSuite
// build -> Arena PLM release -> SolidWorks PDM drawing, plus field changes from
// Procore and the Sheet). Arena and PDM are mocks with sample metadata only.
//
// Demo controls live here too, so the mock HTTP server and the in-process test
// transport behave identically: a record can be removed/restored at its source,
// and a source can be put into an outage.

import type { DemoCase, DemoCaseId, ScenarioId, SourceSystem } from '../types';
import { SCENARIO_SPECS, TRACED_COMPLAINT_ID, TRACED_SERIAL, generateRaw, type RawDataset } from '../data/raw';
import { SOURCE_FIXTURES } from '../data/sources';

export const SOURCE_SYSTEMS: SourceSystem[] = ['complaints', 'procore', 'netsuite', 'plm', 'pdm', 'sheets'];

export interface SourcePayload {
  system: SourceSystem;
  scenarioId: ScenarioId;
  asOf: string; // when the source system's own data was current (fixture)
  recordCount: number;
  data: Partial<Omit<RawDataset, 'scenarioId'>>;
}

export class SourceUnavailableError extends Error {
  constructor(
    public system: SourceSystem,
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const rawCache = new Map<ScenarioId, RawDataset>();
function raw(id: ScenarioId): RawDataset {
  let r = rawCache.get(id);
  if (!r) {
    r = generateRaw(SCENARIO_SPECS.find((s) => s.id === id)!);
    rawCache.set(id, r);
  }
  return r;
}

// ---- demo state ----
const removed = new Map<ScenarioId, Set<string>>(); // `${system}:${recordId}`
const outages = new Set<SourceSystem>();
const activeCases = new Set<DemoCaseId>();

export const DEMO_CASE_IDS: DemoCaseId[] = ['revision-conflict', 'missing-drawing'];

/** Demo: the factory build date on the traced panel's NetSuite record when the conflict is on. */
export const CONFLICT_BUILT_AT = '2025-02-18T14:00:00Z';
const DRAWING_LINK_ID = 'LINK-WP-210-C';

/** The design-trace demo cases, described for one scenario (both apply to every scenario). */
export function demoCases(scenarioId: ScenarioId): DemoCase[] {
  const build = raw(scenarioId).netsuiteBuilds.find((b) => b.serial === TRACED_SERIAL)!;
  return [
    {
      id: 'revision-conflict',
      title: "Factory revision doesn't match Arena",
      description: `NetSuite build ${build.buildId} for panel ${TRACED_SERIAL} is amended to say rev C was built on ${CONFLICT_BUILT_AT.slice(0, 10)}, before Arena released rev C (ECO-0412, effective 2025-03-01).`,
      system: 'netsuite',
      recordId: build.buildId,
      complaintId: TRACED_COMPLAINT_ID,
      active: activeCases.has('revision-conflict'),
    },
    {
      id: 'missing-drawing',
      title: 'Drawing link missing in SolidWorks PDM',
      description: `PDM link ${DRAWING_LINK_ID} (drawing WP-210.SLDDRW version 7 to the Arena rev C release) is removed. NetSuite and Arena still agree on rev C.`,
      system: 'pdm',
      recordId: DRAWING_LINK_ID,
      complaintId: TRACED_COMPLAINT_ID,
      active: activeCases.has('missing-drawing'),
    },
  ];
}

export function setCase(id: DemoCaseId, active: boolean): void {
  if (active) activeCases.add(id);
  else activeCases.delete(id);
}

/** Demo 1: CMP-48213's panel P-7731 was built under this NetSuite record. */
export function demoMissingBuild() {
  const scenarioId: ScenarioId = 'balanced-crews';
  const build = raw(scenarioId).netsuiteBuilds.find((b) => b.serial === TRACED_SERIAL)!;
  return { scenarioId, complaintId: TRACED_COMPLAINT_ID, serial: TRACED_SERIAL, buildId: build.buildId, removed: isRemoved(scenarioId, 'netsuite', build.buildId) };
}

function isRemoved(id: ScenarioId, system: SourceSystem, recordId: string): boolean {
  return removed.get(id)?.has(`${system}:${recordId}`) ?? false;
}

export function setRecordRemoved(id: ScenarioId, system: SourceSystem, recordId: string, remove: boolean): void {
  const set = removed.get(id) ?? new Set<string>();
  if (remove) set.add(`${system}:${recordId}`);
  else set.delete(`${system}:${recordId}`);
  removed.set(id, set);
}

export function setOutage(system: SourceSystem, down: boolean): void {
  if (down) outages.add(system);
  else outages.delete(system);
}

export function mockState() {
  return {
    outages: [...outages],
    removed: Object.fromEntries([...removed].map(([k, v]) => [k, [...v]])),
    missingBuild: demoMissingBuild(),
    cases: [...activeCases],
  };
}

export function resetMock(): void {
  removed.clear();
  outages.clear();
  activeCases.clear();
}

/** What GET /<system>/<scenario> returns. Throws SourceUnavailableError during an outage. */
export function readSource(system: SourceSystem, id: ScenarioId): SourcePayload {
  if (outages.has(system)) {
    throw new SourceUnavailableError(system, 503, `${system} API unavailable (503 Service Unavailable)`);
  }
  const r = raw(id);
  const keep = <T>(recordId: (x: T) => string) => (x: T) => !isRemoved(id, system, recordId(x));
  let data: SourcePayload['data'];
  switch (system) {
    case 'complaints':
      data = { complaints: r.complaints.filter(keep((c) => c.caseId)) };
      break;
    case 'procore':
      data = {
        procoreProjects: r.procoreProjects.filter(keep((p) => p.projectId)),
        procoreInstalls: r.procoreInstalls.filter(keep((i) => i.installId)),
        procoreChangeEvents: r.procoreChangeEvents.filter(keep((c) => c.changeEventId)),
      };
      break;
    case 'netsuite': {
      const conflict = activeCases.has('revision-conflict');
      data = {
        netsuiteBuilds: r.netsuiteBuilds
          .filter(keep((b) => b.buildId))
          // Demo: an amended work order whose build date falls before the revision it claims was released.
          .map((b) => (conflict && b.serial === TRACED_SERIAL ? { ...b, builtAt: CONFLICT_BUILT_AT, version: b.version + 1 } : b)),
      };
      break;
    }
    case 'plm':
      // Arena PLM: released revisions with their parts lists, and the change orders that released them.
      // The NetSuite <-> Arena revision mapping is owned by engineering and served with Arena.
      data = { plmRevisions: r.plmRevisions.filter(keep((p) => p.recordId)), plmChanges: r.plmChanges.filter(keep((c) => c.ecoId)), xref: r.xref };
      break;
    case 'pdm': {
      // SolidWorks PDM: drawing file versions, and which version is linked to each Arena release.
      const noDrawing = activeCases.has('missing-drawing');
      data = {
        pdmFiles: r.pdmFiles.filter(keep((f) => f.fileId)),
        pdmLinks: r.pdmLinks.filter(keep((l) => l.linkId)).filter((l) => !(noDrawing && l.linkId === DRAWING_LINK_ID)),
      };
      break;
    }
    case 'sheets':
      data = { sheetRows: r.sheetRows.filter(keep((s) => `row-${s.row}`)) };
      break;
  }
  const recordCount = Object.values(data).reduce((n, v) => n + (Array.isArray(v) ? v.length : 0), 0);
  return { system, scenarioId: id, asOf: SOURCE_FIXTURES.find((s) => s.sourceSystem === system)!.lastSyncedAt, recordCount, data };
}

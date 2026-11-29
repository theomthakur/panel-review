// Ingestion: pull each source system into RAW STAGING, keep the last good snapshot when
// a pull fails, then rebuild the redacted CORE layer (joins across systems) from staging.
// Everything the dashboard and Ask AI read (serving views) is built from that core.
//
// Transport: the running app pulls over HTTP from the mock source server (SOURCES_URL).
// Tests use the same pipeline in-process (no sockets), against the same fixture-backed
// source code, including the demo controls.

import { createHash } from 'node:crypto';
import type { ScenarioId, SourceFreshness, SourceSyncStatus, SourceSystem } from '../types';
import { FIXED_NOW_MS } from '../config';
import { SCENARIO_SPECS, type RawDataset } from '../data/raw';
import { buildCore, type CoreDataset } from '../data/core';
import { SOURCE_FIXTURES } from '../data/sources';
import { SOURCE_SYSTEMS, mockState, readSource, resetMock, setCase, setOutage, setRecordRemoved, type SourcePayload } from './fixture-sources';
import type { DemoCaseId } from '../types';

type MockState = ReturnType<typeof mockState>;

export interface SourceTransport {
  kind: 'http' | 'in-process';
  baseUrl: string | null;
  fetch(system: SourceSystem, scenarioId: ScenarioId): Promise<SourcePayload>;
  admin: {
    setRecord(system: SourceSystem, scenarioId: ScenarioId, recordId: string, removed: boolean): Promise<MockState>;
    setOutage(system: SourceSystem, down: boolean): Promise<MockState>;
    setCase(caseId: DemoCaseId, active: boolean): Promise<MockState>;
    state(): Promise<MockState>;
    reset(): Promise<MockState>;
  };
}

export function inProcessTransport(): SourceTransport {
  return {
    kind: 'in-process',
    baseUrl: null,
    fetch: async (system, id) => readSource(system, id),
    admin: {
      setRecord: async (system, id, recordId, removed) => (setRecordRemoved(id, system, recordId, removed), mockState()),
      setOutage: async (system, down) => (setOutage(system, down), mockState()),
      setCase: async (caseId, active) => (setCase(caseId, active), mockState()),
      state: async () => mockState(),
      reset: async () => (resetMock(), mockState()),
    },
  };
}

export function httpTransport(baseUrl: string): SourceTransport {
  const base = baseUrl.replace(/\/$/, '');
  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${base}${path}`, { ...init, signal: AbortSignal.timeout(5000), headers: { 'Content-Type': 'application/json' } });
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code ?? (e as Error).name;
      throw new Error(`Could not reach ${base}${path} (${cause})`);
    }
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${base}${path}${body?.message ? `: ${body.message}` : ''}`);
    return body as T;
  }
  return {
    kind: 'http',
    baseUrl: base,
    fetch: (system, id) => call<SourcePayload>(`/${system}/${id}`),
    admin: {
      setRecord: (system, scenarioId, recordId, removed) =>
        call('/admin/records', { method: 'POST', body: JSON.stringify({ system, scenarioId, recordId, removed }) }),
      setOutage: (system, down) => call('/admin/outage', { method: 'POST', body: JSON.stringify({ system, down }) }),
      setCase: (caseId, active) => call('/admin/cases', { method: 'POST', body: JSON.stringify({ caseId, active }) }),
      state: () => call('/admin/state'),
      reset: () => call('/admin/reset', { method: 'POST', body: '{}' }),
    },
  };
}

// ---- raw staging + sync status (last good snapshot per scenario x system) ----
interface Staged {
  payload: SourcePayload; // exactly as fetched: raw, unredacted (PII stays here)
  fetchedAt: string;
  hash: string;
}

const key = (id: ScenarioId, s: SourceSystem) => `${id}|${s}`;
const staging = new Map<string, Staged>();
const status = new Map<string, SourceSyncStatus>();
const cores = new Map<ScenarioId, CoreDataset>();
let transport: SourceTransport = inProcessTransport();
let running: Promise<SyncRun> | null = null;
let lastRun: SyncRun | null = null;

export interface SyncRun {
  startedAt: string;
  finishedAt: string;
  ok: number;
  failed: number;
  failures: { scenarioId: ScenarioId; system: SourceSystem; error: string }[];
}

export class SourcesNotReadyError extends Error {}

export function useTransport(t: SourceTransport): void {
  transport = t;
}
export function currentTransport(): SourceTransport {
  return transport;
}

/** Tests only: forget everything staged. */
export function resetIngestForTests(): void {
  staging.clear();
  status.clear();
  cores.clear();
  lastRun = null;
}

/** Pull every source for every scenario. Failed pulls keep the previous snapshot. */
export function syncAll(): Promise<SyncRun> {
  if (running) return running; // a double-click joins the sync already in progress
  running = (async () => {
    const startedAt = new Date().toISOString();
    const failures: SyncRun['failures'] = [];
    let ok = 0;
    for (const spec of SCENARIO_SPECS) {
      for (const system of SOURCE_SYSTEMS) {
        const k = key(spec.id, system);
        const prev = status.get(k);
        const attemptAt = new Date().toISOString();
        try {
          const payload = await transport.fetch(system, spec.id);
          const hash = createHash('sha256').update(JSON.stringify(payload.data)).digest('hex').slice(0, 12);
          staging.set(k, { payload, fetchedAt: attemptAt, hash });
          status.set(k, { ok: true, lastAttemptAt: attemptAt, lastSuccessAt: attemptAt, error: null, recordCount: payload.recordCount, dataAsOf: payload.asOf, snapshotHash: hash });
          ok++;
        } catch (e) {
          const error = (e as Error).message;
          failures.push({ scenarioId: spec.id, system, error });
          status.set(k, {
            ok: false,
            lastAttemptAt: attemptAt,
            lastSuccessAt: prev?.lastSuccessAt ?? null,
            error,
            recordCount: prev?.recordCount ?? null,
            dataAsOf: prev?.dataAsOf ?? null,
            snapshotHash: prev?.snapshotHash ?? null,
          });
        }
      }
      rebuild(spec.id);
    }
    lastRun = { startedAt, finishedAt: new Date().toISOString(), ok, failed: failures.length, failures };
    return lastRun;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Join the staged snapshots into the redacted core layer (only once every source has one). */
function rebuild(id: ScenarioId): void {
  const parts = SOURCE_SYSTEMS.map((s) => staging.get(key(id, s)));
  if (parts.some((p) => !p)) return;
  const raw: RawDataset = {
    scenarioId: id,
    complaints: [],
    procoreProjects: [],
    procoreInstalls: [],
    procoreChangeEvents: [],
    netsuiteBuilds: [],
    plmRevisions: [],
    plmChanges: [],
    pdmFiles: [],
    pdmLinks: [],
    sheetRows: [],
    xref: [],
    asOf: {},
  };
  for (const p of parts as Staged[]) {
    Object.assign(raw, p.payload.data);
    raw.asOf![p.payload.system] = p.payload.asOf;
  }
  cores.set(id, buildCore(raw));
}

export function getCore(id: ScenarioId): CoreDataset {
  const c = cores.get(id);
  if (!c) throw new SourcesNotReadyError('Source data has not been synced yet. Start the mock source server and sync.');
  return c;
}

export function isReady(): boolean {
  return SCENARIO_SPECS.every((s) => cores.has(s.id));
}

/** Freshness per source: data as of (from the source) plus this app's sync status. */
export function freshnessFor(id: ScenarioId): SourceFreshness[] {
  return SOURCE_FIXTURES.map((f) => {
    const st = status.get(key(id, f.sourceSystem)) ?? null;
    const asOf = st?.dataAsOf ?? f.lastSyncedAt;
    const behind = FIXED_NOW_MS - Date.parse(asOf) > f.freshnessTargetMinutes * 60_000;
    return {
      sourceSystem: f.sourceSystem,
      label: f.label,
      lastSyncedAt: asOf,
      freshnessTargetMinutes: f.freshnessTargetMinutes,
      stale: behind || (st !== null && !st.ok),
      sync: st,
    };
  });
}

/** Snapshot fingerprint per source, part of the evidence version. */
export function snapshotFingerprint(id: ScenarioId): string[] {
  return SOURCE_SYSTEMS.map((s) => {
    const st = status.get(key(id, s));
    return `${s}:${st?.snapshotHash ?? 'none'}:${st?.ok ? 'ok' : 'failed'}`;
  });
}

export function lastSyncRun(): SyncRun | null {
  return lastRun;
}

/** For the running app: initial sync with retries until every source has a snapshot. */
export async function initialSync(log = console.log): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const run = await syncAll();
    if (isReady()) {
      log(`Initial sync complete: ${run.ok} source pulls ok${run.failed ? `, ${run.failed} failed` : ''}.`);
      return;
    }
    if (attempt === 1 || attempt % 10 === 0) log(`Waiting for source systems (${run.failures[0]?.error ?? 'not ready'})...`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

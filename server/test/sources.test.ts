import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import request from 'supertest';
import { createApp } from '../src/app';
import { createMockSourcesApp } from '../src/mock-sources';
import { httpTransport, inProcessTransport, syncAll, useTransport, freshnessFor, getCore } from '../src/sources/ingest';
import { resetMock, setOutage, setRecordRemoved, demoMissingBuild } from '../src/sources/fixture-sources';
import { buildInvestigation } from '../src/serving/investigation';
import { evidenceChain } from '../src/serving/complaints';
import type { SourcesOverview } from '../src/types';
import { listening } from './listening';

const actor = { user: 'pm.alex', agent: 'agent:leak-investigator', mode: 'read_only_investigation' as const };
const app = await listening(createApp());

afterEach(async () => {
  // leave the shared fixture sources healthy for the next test
  resetMock();
  useTransport(inProcessTransport());
  await syncAll();
});

describe('pulling sources over HTTP from the mock source server', () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    server = createMockSourcesApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise((r) => server.close(r)));

  it('each system has its own endpoint; the app joins them into the same investigation', async () => {
    const raw = (await (await fetch(`${base}/netsuite/balanced-crews`)).json()) as { data: Record<string, unknown> };
    expect(Object.keys(raw.data)).toEqual(['netsuiteBuilds']); // NetSuite serves only builds
    expect(((await fetch(`${base}/plm/balanced-crews`).then((r) => r.json())) as { data: { xref: unknown[] } }).data.xref.length).toBeGreaterThan(0);
    useTransport(httpTransport(base));
    const run = await syncAll();
    expect(run).toMatchObject({ ok: 12, failed: 0 }); // 6 systems x 2 scenarios
    const inv = buildInvestigation('balanced-crews', actor);
    expect(inv.headline.revC).toMatchObject({ leakHomes: 41, verifiedHomes: 180 });
    expect(inv.headline.revB).toMatchObject({ leakHomes: 9, verifiedHomes: 210 });
    expect(buildInvestigation('one-crew-dominates', actor).decision.outcome).toBe('inconclusive');
    const fr = freshnessFor('balanced-crews');
    expect(fr.every((s) => s.sync?.ok && (s.sync.recordCount ?? 0) > 0)).toBe(true);
  });

  it('a source outage over HTTP keeps the last good snapshot and reports the error', async () => {
    useTransport(httpTransport(base));
    await syncAll();
    const before = freshnessFor('balanced-crews').find((s) => s.sourceSystem === 'procore')!;
    await httpTransport(base).admin.setOutage('procore', true);
    const run = await syncAll();
    expect(run.failed).toBe(2); // procore, both scenarios
    const after = freshnessFor('balanced-crews').find((s) => s.sourceSystem === 'procore')!;
    expect(after.sync).toMatchObject({ ok: false, lastSuccessAt: before.sync!.lastSuccessAt, recordCount: before.sync!.recordCount });
    expect(after.sync!.error).toMatch(/HTTP 503/);
    expect(after.stale).toBe(true);
    expect(buildInvestigation('balanced-crews', actor).headline.revC.verifiedHomes).toBe(180); // still served
    expect((await httpTransport(base).admin.state()).outages).toEqual(['procore']); // GET /admin/state is not a source route
    await httpTransport(base).admin.setOutage('procore', false);
  });

  it('an unreachable source server is an error, not a crash', async () => {
    useTransport(httpTransport('http://127.0.0.1:1'));
    const run = await syncAll();
    expect(run.failed).toBe(12);
    expect(run.failures[0].error).toMatch(/Could not reach/);
    expect(getCore('balanced-crews').complaints.length).toBe(140); // last good snapshot
  });
});

describe('demo 1: a complaint whose NetSuite build record is missing', () => {
  it('missing build -> chain broken and not verified; restore + sync -> verified again', async () => {
    const mb = demoMissingBuild();
    expect(mb).toMatchObject({ scenarioId: 'balanced-crews', complaintId: 'CMP-48213', serial: 'P-7731', buildId: 'WO-10332' });
    const v0 = buildInvestigation('balanced-crews', actor);
    expect(evidenceChain(getCore('balanced-crews'), 'CMP-48213')!.grade).toBe('verified');

    setRecordRemoved('balanced-crews', 'netsuite', mb.buildId, true);
    // nothing changes until the next sync
    expect(evidenceChain(getCore('balanced-crews'), 'CMP-48213')!.grade).toBe('verified');
    await syncAll();
    const broken = evidenceChain(getCore('balanced-crews'), 'CMP-48213')!;
    expect(broken.grade).toBe('unknown');
    expect(broken.links.find((l) => l.step === 'panel_to_build_record')!.status).toBe('missing');
    const v1 = buildInvestigation('balanced-crews', actor);
    expect(v1.coverage.byGrade.verified).toBe(v0.coverage.byGrade.verified - 1);
    expect(v1.evidenceVersion).not.toBe(v0.evidenceVersion);

    setRecordRemoved('balanced-crews', 'netsuite', mb.buildId, false);
    await syncAll();
    const fixed = evidenceChain(getCore('balanced-crews'), 'CMP-48213')!;
    expect(fixed.grade).toBe('verified');
    expect(fixed.links.map((l) => l.status)).toEqual(['linked', 'linked', 'linked', 'linked', 'linked', 'none_found']);
    const v2 = buildInvestigation('balanced-crews', actor);
    expect(v2.coverage.byGrade.verified).toBe(v0.coverage.byGrade.verified);
    expect(v2.evidenceVersion).toBe(v0.evidenceVersion); // same data, same version
  });
});

describe('demo 2: a source outage (in-process transport)', () => {
  it('keeps the last good snapshot, marks the source stale, and surfaces it in the investigation', async () => {
    setOutage('netsuite', true);
    await syncAll();
    const inv = buildInvestigation('one-crew-dominates', actor);
    const ns = inv.sources.find((s) => s.sourceSystem === 'netsuite')!;
    expect(ns).toMatchObject({ stale: true, sync: { ok: false } });
    expect(ns.sync!.lastSuccessAt).not.toBeNull();
    expect(inv.decision.outcome).toBe('inconclusive'); // decision still from the last good snapshot
    expect(inv.narrative.paragraphs.join(' ')).toMatch(/NetSuite/);
  });
});

describe('sources API', () => {
  it('GET /api/sources, POST /api/sources/sync, and the demo controls', async () => {
    const o = (await request(app).get('/api/sources?scenarioId=balanced-crews').expect(200)).body as SourcesOverview;
    expect(o.sources.map((s) => s.sourceSystem)).toEqual(['complaints', 'procore', 'netsuite', 'plm', 'pdm', 'sheets']);
    expect(o.sources.every((s) => s.sync?.ok)).toBe(true);
    expect(o.demo.missingBuild.removed).toBe(false);

    const removed = (await request(app).post('/api/demo/sources/missing-build').send({ removed: true, scenarioId: 'balanced-crews' }).expect(200)).body as SourcesOverview;
    expect(removed.demo.missingBuild.removed).toBe(true);
    await request(app).post('/api/demo/sources/outage').send({ system: 'plm', down: true }).expect(200);
    const synced = (await request(app).post('/api/sources/sync').send({ scenarioId: 'balanced-crews' }).expect(200)).body as SourcesOverview;
    const plm = synced.sources.find((s) => s.sourceSystem === 'plm')!;
    expect(plm.sync).toMatchObject({ ok: false });
    expect(plm.sync!.error).toMatch(/unavailable/);
    expect(synced.demo.outages).toEqual(['plm']);
    const ev = (await request(app).get('/api/scenarios/balanced-crews/complaints/CMP-48213/evidence').expect(200)).body;
    expect(ev.grade).toBe('unknown');
    const audit = (await request(app).get('/api/audit')).body.entries;
    expect(audit.find((e: { action: string }) => e.action === 'sync_sources')).toMatchObject({ decision: 'denied' });
    await request(app).post('/api/demo/sources/outage').send({ system: 'nope', down: true }).expect(400);
  });

  it('two simultaneous syncs share one run', async () => {
    const [a, b] = await Promise.all([syncAll(), syncAll()]);
    expect(a).toBe(b);
  });
});

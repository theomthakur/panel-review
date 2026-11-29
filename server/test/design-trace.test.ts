// The design side of the trace: one complaint followed from Procore (installed panel) to
// NetSuite (factory build), Arena PLM (released design, parts list, change order) and
// SolidWorks PDM (the drawing version linked to that release). Synthetic data only.
import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { inProcessTransport, syncAll, useTransport, getCore } from '../src/sources/ingest';
import { resetMock, setCase } from '../src/sources/fixture-sources';
import { buildInvestigation } from '../src/serving/investigation';
import { evidenceChain } from '../src/serving/complaints';
import { linkCoverage } from '../src/serving/analytics';
import { runTool } from '../src/ask/tools';
import type { EvidenceChain, ScenarioId, SourcesOverview } from '../src/types';
import { listening } from './listening';

const actor = { user: 'pm.alex', agent: 'agent:leak-investigator', mode: 'read_only_investigation' as const };
const app = await listening(createApp());
const SCENARIOS: ScenarioId[] = ['balanced-crews', 'one-crew-dominates'];
const chain = (id: ScenarioId) => evidenceChain(getCore(id), 'CMP-48213')!;
const link = (c: EvidenceChain, step: string) => c.links.find((l) => l.step === step)!;

afterEach(async () => {
  resetMock();
  useTransport(inProcessTransport());
  await syncAll();
});

describe('clean trace: CMP-48213 from Procore to the SolidWorks drawing', () => {
  for (const id of SCENARIOS) {
    it(`${id}: every link agrees and each record says what it proves`, () => {
      const c = chain(id);
      expect(c.grade).toBe('verified');
      expect(c.trace).toMatchObject({ status: 'verified', owner: null });
      expect(c.links.map((l) => l.status)).toEqual(['linked', 'linked', 'linked', 'linked', 'linked', 'none_found']);

      expect(link(c, 'home_to_installed_panel').records[0]).toMatchObject({ sourceSystem: 'procore' });
      expect(link(c, 'panel_to_build_record').records[0]).toMatchObject({ sourceSystem: 'netsuite' });
      const arena = link(c, 'build_to_plm_revision').records;
      expect(arena.map((r) => r.sourceId)).toEqual(['PLM-WP-210-C', 'PLM-WP-210-C/BOM', 'ECO-0412']);
      expect(arena.every((r) => r.sourceSystem === 'plm' && r.url.startsWith('https://arena.example.test/'))).toBe(true);
      expect(arena[1].summary).toMatch(/PN-5188 Wet-area membrane/);
      const pdm = link(c, 'release_to_drawing').records;
      expect(pdm.map((r) => r.sourceId)).toEqual(['LINK-WP-210-C', 'WP-210.SLDDRW@7']);
      expect(pdm[1].url).toBe('https://pdm.example.test/vault/WP-210/WP-210.SLDDRW?version=7');
      expect(pdm[1].summary).toMatch(/sample metadata/);
      for (const l of c.links) for (const r of l.records) expect(r.proves.length).toBeGreaterThan(10);
    });
  }

  it('rev B complaints link to the rev B release and its drawing', () => {
    const core = getCore('balanced-crews');
    const b = core.complaints.find((x) => x.grade === 'verified' && x.revision === 'B')!;
    const c = evidenceChain(core, b.id)!;
    expect(link(c, 'build_to_plm_revision').records.map((r) => r.sourceId)).toEqual(['PLM-WP-210-B', 'PLM-WP-210-B/BOM', 'ECO-0298']);
    expect(link(c, 'release_to_drawing').records[1].sourceId).toBe('WP-210.SLDDRW@4');
  });

  it('the investigation names the traced complaint, and the Sources page lists Arena PLM and SolidWorks PDM', async () => {
    expect(buildInvestigation('balanced-crews', actor).traceComplaintId).toBe('CMP-48213');
    const o = (await request(app).get('/api/sources?scenarioId=balanced-crews').expect(200)).body as SourcesOverview;
    expect(o.sources.find((s) => s.sourceSystem === 'plm')!.label).toBe('Arena PLM');
    expect(o.sources.find((s) => s.sourceSystem === 'pdm')!).toMatchObject({ label: 'SolidWorks PDM', sync: { ok: true } });
    expect(o.demo.cases.map((c) => [c.id, c.active])).toEqual([['revision-conflict', false], ['missing-drawing', false]]);
  });
});

describe('conflicting revision: NetSuite says rev C was built before Arena released it', () => {
  it('turns on at the source, shows after the sync, and names who should check it', async () => {
    const v0 = buildInvestigation('balanced-crews', actor);
    const on = (await request(app).post('/api/demo/sources/case').send({ caseId: 'revision-conflict', active: true, scenarioId: 'balanced-crews' }).expect(200)).body as SourcesOverview;
    expect(on.demo.cases.find((c) => c.id === 'revision-conflict')).toMatchObject({ active: true, system: 'netsuite', recordId: 'WO-10332', complaintId: 'CMP-48213' });
    expect(chain('balanced-crews').grade).toBe('verified'); // nothing changes until the next sync

    await request(app).post('/api/sources/sync').send({}).expect(200);
    for (const id of SCENARIOS) {
      const c = chain(id);
      expect(c.grade).toBe('conflicting');
      expect(c.complaint.revision).toBeNull();
      expect(c.trace.status).toBe('conflict');
      expect(c.trace.owner).toMatch(/Manufacturing engineering/);
      const arena = link(c, 'build_to_plm_revision');
      expect(arena.status).toBe('conflicting');
      expect(arena.note).toMatch(/built on 2025-02-18, but Arena released rev C on 2025-03-01 \(ECO-0412\)\. On 2025-02-18 the released revision was rev B/);
      expect(arena.records.map((r) => r.sourceSystem)).toEqual(['netsuite', 'plm', 'plm', 'plm']);
      expect(link(c, 'panel_to_build_record').status).toBe('linked'); // the build record itself is there
      expect(link(c, 'release_to_drawing').note).toMatch(/in conflict/);
    }
    const v1 = buildInvestigation('balanced-crews', actor);
    expect(v1.coverage.byGrade.verified).toBe(v0.coverage.byGrade.verified - 1);
    expect(v1.coverage.byGrade.conflicting).toBe(1);
    expect(linkCoverage('balanced-crews', v1.evidenceVersion)).toMatchObject({ conflictingRevision: 1, missingDrawingLink: 0 });

    const ask = runTool('get_complaint_evidence', { complaintId: 'CMP-48213' }, { scenarioId: 'balanced-crews', user: 'pm.alex' });
    const fields = Object.fromEntries(ask.citable[0].record.fields.map((f) => [f.name, f.value]));
    expect(fields.trace).toMatch(/^conflict:/);
    expect(fields.whoChecks).toMatch(/Manufacturing engineering/);
    expect(ask.gaps.join(' ')).toMatch(/conflicting/);

    const audit = (await request(app).get('/api/audit')).body.entries;
    expect(audit.find((e: { action: string }) => e.action === 'demo_source_case')).toMatchObject({ target: 'netsuite WO-10332', decision: 'allowed' });

    await request(app).post('/api/demo/sources/case').send({ caseId: 'revision-conflict', active: false }).expect(200);
    await syncAll();
    expect(chain('balanced-crews').trace.status).toBe('verified');
    expect(buildInvestigation('balanced-crews', actor).evidenceVersion).toBe(v0.evidenceVersion);
  });

  it('rejects unknown cases', async () => {
    await request(app).post('/api/demo/sources/case').send({ caseId: 'nope', active: true }).expect(400);
    await request(app).post('/api/demo/sources/case').send({ caseId: 'missing-drawing' }).expect(400);
  });
});

describe('missing drawing link: a separate gap that keeps the verified match', () => {
  it('keeps every grade, rate and decision, and counts the drawing gap on its own', async () => {
    const before = Object.fromEntries(SCENARIOS.map((id) => [id, buildInvestigation(id, actor)]));
    setCase('missing-drawing', true);
    await syncAll();
    for (const id of SCENARIOS) {
      const c = chain(id);
      expect(c.grade).toBe('verified');
      expect(c.complaint.revision).toBe('C');
      expect(c.trace.status).toBe('drawing_missing');
      expect(c.trace.owner).toMatch(/Design engineering/);
      expect(link(c, 'build_to_plm_revision').status).toBe('linked');
      const dw = link(c, 'release_to_drawing');
      expect(dw.status).toBe('missing');
      expect(dw.note).toMatch(/build-to-Arena match above still stands/);

      const inv = buildInvestigation(id, actor);
      expect(inv.coverage).toEqual(before[id].coverage);
      expect(inv.headline).toEqual(before[id].headline);
      expect(inv.decision).toEqual(before[id].decision);

      // Every complaint verified to rev C (including field-modified ones) now shows the drawing gap; rev B is untouched.
      const core = getCore(id);
      const revC = core.complaints.filter((x) => {
        const p = x.homeId ? core.panels.get(x.homeId) : null;
        return p?.plm?.method === 'xref' && p.build?.revision === 'C' && !p.conflict;
      }).length;
      const lc = linkCoverage(id, inv.evidenceVersion);
      expect(lc.missingDrawingLink).toBe(revC);
      expect(lc.missingDrawingLink).toBeGreaterThan(0);
      expect(lc.missingBuildOrRevision).toBe(linkCoverage(id, before[id].evidenceVersion).missingBuildOrRevision);
    }
    const b = getCore('balanced-crews').complaints.find((x) => x.grade === 'verified' && x.revision === 'B')!;
    expect(evidenceChain(getCore('balanced-crews'), b.id)!.trace.status).toBe('verified');

    const ask = runTool('get_complaint_evidence', { complaintId: 'CMP-48213' }, { scenarioId: 'one-crew-dominates', user: 'pm.alex' });
    expect(ask.gaps.join(' ')).toMatch(/drawing \(SolidWorks PDM\) is missing \(the revision itself is still verified\)/);
  });
});

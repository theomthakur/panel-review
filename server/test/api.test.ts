import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { resetState, setRealNow } from '../src/state';
import { SCENARIO_SPECS, collectRawPii, generateRaw } from '../src/data/raw';
import { getCore } from '../src/data';
import { citationCheck } from '../src/narrative';
import { listening } from './listening';
import type {
  AuditLog,
  ChangeRequestDraft,
  ChangeRequestPreview,
  ComplaintPage,
  EvidenceChain,
  FieldOpsPreview,
  Investigation,
  ScenarioId,
} from '../src/types';

const app = await listening(createApp());

beforeEach(() => {
  resetState();
  setRealNow(() => Date.now());
});

async function investigation(id: ScenarioId): Promise<Investigation> {
  const res = await request(app).get(`/api/scenarios/${id}/investigation`).expect(200);
  return res.body as Investigation;
}

const check = (inv: Investigation, id: string) => inv.checks.find((c) => c.id === id)!;

describe('basics', () => {
  it('health and scenarios', async () => {
    expect((await request(app).get('/api/health').expect(200)).body).toEqual({ ok: true });
    const s = (await request(app).get('/api/scenarios').expect(200)).body;
    expect(s.map((x: { id: string }) => x.id)).toEqual(['balanced-crews', 'one-crew-dominates']);
  });

  it('404 for unknown scenario, complaint and route', async () => {
    const r = await request(app).get('/api/scenarios/nope/investigation').expect(404);
    expect(r.body.error.code).toBe('scenario_not_found');
    await request(app).get('/api/scenarios/balanced-crews/complaints/CMP-1/evidence').expect(404);
    await request(app).get('/api/nothing').expect(404);
  });

  it('investigation actor, sources and freshness', async () => {
    const inv = (await request(app).get('/api/scenarios/balanced-crews/investigation').set('X-Demo-User', 'pm.sam').expect(200)).body as Investigation;
    expect(inv.actor).toEqual({ user: 'pm.sam', agent: 'agent:leak-investigator', mode: 'read_only_investigation' });
    expect(inv.generatedAt).toBe('2026-11-27T15:00:00Z');
    expect(inv.sources.map((s) => [s.sourceSystem, s.lastSyncedAt, s.stale])).toEqual([
      ['complaints', '2026-11-27T14:40:00Z', false],
      ['procore', '2026-11-27T14:45:00Z', false],
      ['netsuite', '2026-11-27T14:30:00Z', false],
      ['plm', '2026-11-27T14:20:00Z', false],
      ['pdm', '2026-11-27T14:25:00Z', false],
      ['sheets', '2026-11-27T12:10:00Z', true],
    ]);
    const def = await investigation('balanced-crews');
    expect(def.actor.user).toBe('pm.alex');
  });
});

describe.each(['balanced-crews', 'one-crew-dominates'] as ScenarioId[])('shared numbers: %s', (id) => {
  it('headline 41/180 vs 9/210 and coverage 84/140', async () => {
    const inv = await investigation(id);
    expect(inv.headline.revC).toMatchObject({ leakHomes: 41, verifiedHomes: 180 });
    expect(inv.headline.revB).toMatchObject({ leakHomes: 9, verifiedHomes: 210 });
    expect(inv.headline.gapPoints).toBeCloseTo(18.49, 2);
    expect(inv.coverage.totalComplaints).toBe(140);
    expect(inv.coverage.byGrade).toEqual({ verified: 84, inferred: 22, modified: 9, unknown: 25, conflicting: 0 });
    expect(inv.coverage.verifiedShare).toBeCloseTo(0.6, 5);
    expect(inv.coverage.verifiedComplaintHomes).toBe(50);
    expect(inv.coverage.passed).toBe(true);
    expect(inv.checks.map((c) => c.id)).toEqual(['coverage', 'concentration', 'overlap', 'missing_like_verified', 'gap_within_groups']);
  });

  it('per-crew verified homes and complaint mix match the contract', async () => {
    const inv = await investigation(id);
    const spec = SCENARIO_SPECS.find((s) => s.id === id)!;
    for (const row of inv.crews) {
      const v = spec.verifiedHomes[row.crewId];
      expect([row.revC.leakHomes, row.revC.verifiedHomes]).toEqual(v.C);
      expect([row.revB.leakHomes, row.revB.verifiedHomes]).toEqual(v.B);
    }
    for (const m of inv.complaintMix) {
      const u = spec.unverified[m.crewId];
      expect(m.verifiedComplaints).toBe(spec.verifiedComplaints[m.crewId]);
      expect(m.unverifiedComplaints).toBe(u.inferred + u.modified + u.unknown);
    }
    const expectedVerified = id === 'balanced-crews' ? [28, 27, 29] : [2, 3, 79];
    expect(inv.complaintMix.map((m) => m.verifiedComplaints)).toEqual(expectedVerified);
  });

  it('unverified complaints per crew per grade, and revision rules', async () => {
    const spec = SCENARIO_SPECS.find((s) => s.id === id)!;
    const page = (await request(app).get(`/api/scenarios/${id}/complaints?limit=200`).expect(200)).body as ComplaintPage;
    expect(page.total).toBe(140);
    expect(page.items[0].id).toBe('CMP-48001');
    const ids = page.items.map((c) => c.id);
    expect(ids).toEqual(ids.slice().sort());
    for (const crewId of ['crew-1', 'crew-2', 'crew-3']) {
      for (const g of ['inferred', 'modified', 'unknown'] as const) {
        const n = page.items.filter((c) => c.crewId === crewId && c.grade === g).length;
        expect(n, `${crewId} ${g}`).toBe(spec.unverified[crewId][g]);
      }
      const inferredRevs = new Set(page.items.filter((c) => c.crewId === crewId && c.grade === 'inferred').map((c) => c.revision));
      expect(inferredRevs).toEqual(new Set(['B', 'C']));
    }
    for (const c of page.items) {
      if (c.grade === 'unknown') expect(c.revision).toBeNull();
      else expect(['B', 'C']).toContain(c.revision);
    }
    const cmp = page.items.find((c) => c.id === 'CMP-48213')!;
    expect(cmp).toMatchObject({ grade: 'verified', revision: 'C', crewId: 'crew-3', region: 'South' });
    expect(cmp.textRedacted).toBe('Water stain spreading on the bathroom wall, near the shower. Call me at [redacted-phone].');
  });

  it('complaint filters and paging', async () => {
    const r = (await request(app).get(`/api/scenarios/${id}/complaints?grade=verified&revision=C&crewId=crew-3&offset=0&limit=5`).expect(200)).body as ComplaintPage;
    expect(r.items.length).toBe(5);
    expect(r.items.every((c) => c.grade === 'verified' && c.revision === 'C' && c.crewId === 'crew-3')).toBe(true);
    const big = (await request(app).get(`/api/scenarios/${id}/complaints?limit=999`).expect(200)).body as ComplaintPage;
    expect(big.limit).toBe(200);
    await request(app).get(`/api/scenarios/${id}/complaints?grade=bogus`).expect(400);
    await request(app).get(`/api/scenarios/${id}/complaints?offset=-1`).expect(400);
  });

  it('narrative citationCheck passes and every marker resolves', async () => {
    const inv = await investigation(id);
    expect(inv.narrative.generatedBy).toBe('deterministic-template');
    expect(inv.narrative.citationCheck.status).toBe('passed');
    expect(inv.narrative.citationCheck.unresolved).toEqual([]);
    const markers = new Set(inv.narrative.paragraphs.join(' ').match(/\[c\d+\]/g));
    expect(markers.size).toBeGreaterThan(0);
    expect(inv.narrative.citationCheck.checked).toBe(markers.size);
    for (const c of inv.narrative.citations) expect(c.source.url).toMatch(/^https:\/\/[a-z]+\.example\.test\//);
    // a forged citation fails
    const forged = citationCheck(['see [c1] and [c9]'], [{ id: 'c1', label: 'x', source: { ...inv.narrative.citations[0].source, sourceId: 'PLM-WP-210-Z' } }], getCore(id));
    expect(forged).toEqual({ status: 'failed', checked: 2, unresolved: ['c1', 'c9'] });
  });

  it('evidence chain for CMP-48213 is verified with 6 linked steps, Procore to the SolidWorks drawing', async () => {
    const ev = (await request(app).get(`/api/scenarios/${id}/complaints/CMP-48213/evidence`).expect(200)).body as EvidenceChain;
    expect(ev.grade).toBe('verified');
    expect(ev.complaint.customer).toBe('[restricted]');
    expect(ev.links.map((l) => l.step)).toEqual([
      'complaint_to_home',
      'home_to_installed_panel',
      'panel_to_build_record',
      'build_to_plm_revision',
      'release_to_drawing',
      'field_changes_after_install',
    ]);
    expect(ev.links.map((l) => l.status)).toEqual(['linked', 'linked', 'linked', 'linked', 'linked', 'none_found']);
    expect(ev.trace.status).toBe('verified');
    const install = ev.links[1].records[0];
    expect(install.url).toBe(`https://procore.example.test/projects/${ev.complaint.homeId}/installs/P-7731`);
    expect(ev.links[2].records[0].url).toMatch(/^https:\/\/netsuite\.example\.test\/builds\/WO-\d{5}$/);
    expect(ev.links[3].records.map((r) => r.url)).toContain('https://arena.example.test/items/WP-210/revisions/C');
    expect(ev.links[0].records[0].url).toBe('https://complaints.example.test/cases/CMP-48213');
  });

  it('inferred, modified and unknown chains follow the contract table', async () => {
    const page = (await request(app).get(`/api/scenarios/${id}/complaints?limit=200`).expect(200)).body as ComplaintPage;
    const expected = {
      inferred: ['linked', 'missing', 'missing', 'inferred', 'linked', 'none_found'],
      modified: ['linked', 'linked', 'linked', 'linked', 'linked', 'changed'],
      unknown: ['linked', 'missing', 'missing', 'missing', 'missing', 'none_found'],
    } as const;
    for (const g of ['inferred', 'modified', 'unknown'] as const) {
      const c = page.items.find((x) => x.grade === g)!;
      const ev = (await request(app).get(`/api/scenarios/${id}/complaints/${c.id}/evidence`).expect(200)).body as EvidenceChain;
      expect(ev.grade).toBe(g);
      expect(ev.links.map((l) => l.status)).toEqual(expected[g]);
      if (g === 'unknown') expect(ev.links[0].method).toMatch(/address/i);
      if (g === 'modified') expect(ev.links[5].records[0].sourceSystem).toBe('procore');
    }
  });
});

describe('balanced-crews checks and decision', () => {
  it('all five pass; engineering review candidate', async () => {
    const inv = await investigation('balanced-crews');
    expect(check(inv, 'coverage')).toMatchObject({ status: 'pass', threshold: 0.5 });
    expect(check(inv, 'coverage').metric).toBeCloseTo(0.6, 3);
    expect(check(inv, 'concentration').metric).toBeCloseTo(0.333, 3);
    expect(check(inv, 'concentration').status).toBe('pass');
    expect(check(inv, 'overlap')).toMatchObject({ status: 'pass', metric: 3, threshold: 2 });
    expect(check(inv, 'missing_like_verified').metric).toBeCloseTo(0.01, 2);
    expect(check(inv, 'missing_like_verified').status).toBe('pass');
    expect(inv.crews.map((c) => Number(c.gapPoints!.toFixed(1)))).toEqual([19.0, 17.4, 19.0]);
    expect(check(inv, 'gap_within_groups').threshold).toBeCloseTo(9.25, 2);
    expect(check(inv, 'gap_within_groups').status).toBe('pass');
    expect(check(inv, 'gap_within_groups').basis).toMatchObject({ qualifyingCrews: 3, crewNames: ['Crew 1', 'Crew 2', 'Crew 3'] });
    expect(inv.checks.every((c) => c.effect === 'none')).toBe(true);
    expect(inv.decision).toEqual({
      outcome: 'engineering_review_candidate',
      failedChecks: [],
      blockingChecks: [],
      contextChecks: [],
      nextStep: 'draft_change_request',
      candidateRevision: 'C',
      fieldOpsTarget: null,
    });
  });
});

describe('one-crew-dominates checks and decision', () => {
  it('concentration, overlap, mix and gap fail; inconclusive with crew-3 field ops target', async () => {
    const inv = await investigation('one-crew-dominates');
    expect(check(inv, 'coverage').status).toBe('pass');
    expect(check(inv, 'concentration').metric).toBeCloseTo(0.833, 3);
    expect(check(inv, 'concentration').status).toBe('fail');
    expect(check(inv, 'overlap')).toMatchObject({ status: 'fail', metric: 1 });
    expect(check(inv, 'missing_like_verified').metric).toBeCloseTo(0.62, 2);
    expect(check(inv, 'missing_like_verified').status).toBe('fail');
    expect(check(inv, 'gap_within_groups').metric).toBeCloseTo(3.3, 1);
    expect(check(inv, 'gap_within_groups').status).toBe('fail');
    expect(inv.crews.filter((c) => c.comparable).map((c) => c.crewId)).toEqual(['crew-3']);
    expect(inv.decision.outcome).toBe('inconclusive');
    expect(inv.decision.candidateRevision).toBeNull();
    expect(inv.decision.nextStep).toBe('field_ops_check');
    expect(inv.decision.failedChecks).toEqual(['concentration', 'overlap', 'missing_like_verified', 'gap_within_groups']);
    // Three checks block on their own; the within-crew gap rests on one crew, so it's context.
    expect(inv.decision.blockingChecks).toEqual(['concentration', 'overlap', 'missing_like_verified']);
    expect(inv.decision.contextChecks).toEqual(['gap_within_groups']);
    expect(check(inv, 'gap_within_groups').effect).toBe('context');
    expect(check(inv, 'gap_within_groups').basis).toMatchObject({ qualifyingCrews: 1, crewNames: ['Crew 3'] });
    expect(check(inv, 'gap_within_groups').summary).toContain('only qualifying crew (Crew 3)');
    expect(inv.decision.fieldOpsTarget).toEqual({ crewId: 'crew-3', crewName: 'Crew 3', region: 'South', verifiedHomes: 180, leakHomes: 47 });
    const text = inv.narrative.paragraphs.join(' ');
    expect(text).toContain('83%');
    expect(text).toContain('27% vs 23%');
    expect(text).toContain('not naming rev C for engineering review');
    expect(text).toContain('rests on one crew');
    expect(text).toContain('blocks a recommendation on its own: no single crew dominates; crews with both revisions; unverified looks like verified.');
  });
});

describe('change requests', () => {
  it('balanced: preview 201, confirm 201, re-confirm returns the same record', async () => {
    const p = (await request(app).post('/api/scenarios/balanced-crews/change-request-previews').expect(201)).body as ChangeRequestPreview;
    expect(p.willCreateIn).toBe('PLM');
    expect(p.expiresAt).toBe('2026-11-27T15:10:00Z');
    expect(p.payload).toMatchObject({ requestType: 'engineering_change_request', status: 'draft', affectedItem: 'WP-210', currentRevision: 'C', requestedBy: 'pm.alex', draftedBy: 'agent:leak-investigator' });
    const d = (await request(app).post('/api/change-requests').send({ previewId: p.previewId, scenarioId: p.scenarioId, confirm: true }).expect(201)).body as ChangeRequestDraft;
    expect(d.id).toBe('ECR-DRAFT-0001');
    expect(d.recordScope).toBe('local_demo');
    expect(d.recordNote).toMatch(/local demo record/i);
    expect(d.status).toBe('draft_awaiting_engineering_triage');
    expect(d.nextSteps.length).toBe(5);
    expect(d.nextSteps.join(' ')).toMatch(/triage/i);
    expect(d.nextSteps.join(' ')).toMatch(/impact analysis/i);
    expect(d.nextSteps.join(' ')).toMatch(/requester cannot be an approver/i);
    expect(d.nextSteps.join(' ')).toMatch(/effectivity/i);
    expect(d.nextSteps.join(' ')).toMatch(/PLM to NetSuite/);
    const again = await request(app).post('/api/change-requests').send({ previewId: p.previewId, scenarioId: p.scenarioId, confirm: true }).expect(200);
    expect(again.headers['idempotent-replay']).toBe('true');
    expect(again.body.id).toBe('ECR-DRAFT-0001');
    const list = (await request(app).get('/api/change-requests').expect(200)).body as ChangeRequestDraft[];
    expect(list.map((x) => x.id)).toEqual(['ECR-DRAFT-0001']);
  });

  it('one-crew-dominates: preview 409 not_eligible, audited as denied', async () => {
    const r = await request(app).post('/api/scenarios/one-crew-dominates/change-request-previews').expect(409);
    expect(r.body.error.code).toBe('not_eligible');
    const log = (await request(app).get('/api/audit').expect(200)).body as AuditLog;
    expect(log.entries[0]).toMatchObject({ action: 'create_change_request_preview', decision: 'denied', mode: 'change_request_session' });
  });

  it('confirm body rules: confirm:false 400, unknown preview 404, expired 410', async () => {
    const p = (await request(app).post('/api/scenarios/balanced-crews/change-request-previews').expect(201)).body as ChangeRequestPreview;
    await request(app).post('/api/change-requests').send({ previewId: p.previewId, scenarioId: p.scenarioId, confirm: false }).expect(400);
    await request(app).post('/api/change-requests').send({ previewId: p.previewId }).expect(400);
    await request(app).post('/api/change-requests').send({ previewId: 'PRV-9999', scenarioId: 'balanced-crews', confirm: true }).expect(404);
    const t0 = Date.now();
    setRealNow(() => t0 + 11 * 60_000);
    const exp = await request(app).post('/api/change-requests').send({ previewId: p.previewId, scenarioId: p.scenarioId, confirm: true }).expect(410);
    expect(exp.body.error.code).toBe('preview_expired');
  });
});

describe('field-ops requests', () => {
  it('one-crew-dominates: preview 201 targeting crew-3, confirm 201, re-confirm returns the same record', async () => {
    const p = (await request(app).post('/api/scenarios/one-crew-dominates/field-ops-previews').expect(201)).body as FieldOpsPreview;
    expect(p.willCreateIn).toBe('Field operations queue');
    expect(p.payload).toMatchObject({ crewId: 'crew-3', region: 'South', homesInScope: 180, leakHomes: 47 });
    const req = (await request(app).post('/api/field-ops-requests').send({ previewId: p.previewId, scenarioId: p.scenarioId, confirm: true }).expect(201)).body;
    expect(req).toMatchObject({ id: 'FOC-0001', status: 'open', createdBy: 'pm.alex', recordScope: 'local_demo' });
    const again = await request(app).post('/api/field-ops-requests').send({ previewId: p.previewId, scenarioId: p.scenarioId, confirm: true }).expect(200);
    expect(again.body.id).toBe('FOC-0001');
    await request(app).post('/api/field-ops-requests').send({ previewId: p.previewId, scenarioId: p.scenarioId, confirm: false }).expect(400);
    expect((await request(app).get('/api/field-ops-requests').expect(200)).body).toHaveLength(1);
  });

  it('balanced: field-ops preview 409 not_eligible', async () => {
    const r = await request(app).post('/api/scenarios/balanced-crews/field-ops-previews').expect(409);
    expect(r.body.error.code).toBe('not_eligible');
  });

  it('a field-ops preview id cannot confirm a change request', async () => {
    const p = (await request(app).post('/api/scenarios/one-crew-dominates/field-ops-previews').expect(201)).body as FieldOpsPreview;
    await request(app).post('/api/change-requests').send({ previewId: p.previewId, scenarioId: p.scenarioId, confirm: true }).expect(404);
  });
});

describe('audit and reset', () => {
  it('audit is newest first and reset clears it and the counters', async () => {
    await investigation('balanced-crews');
    await request(app).get('/api/scenarios/balanced-crews/complaints/CMP-48213/evidence').expect(200);
    const log = (await request(app).get('/api/audit').expect(200)).body as AuditLog;
    expect(log.entries.map((e) => e.action)).toEqual(['read_evidence', 'read_investigation']);
    expect(log.entries[1]).toMatchObject({ id: 'AUD-0001', user: 'pm.alex', agent: 'agent:leak-investigator', mode: 'read_only_investigation', decision: 'allowed' });
    await request(app).post('/api/reset').expect(204);
    expect(((await request(app).get('/api/audit')).body as AuditLog).entries).toEqual([]);
    const p = (await request(app).post('/api/scenarios/balanced-crews/change-request-previews').expect(201)).body as ChangeRequestPreview;
    expect(p.previewId).toBe('PRV-0001');
  });
});

describe('masking: no PII leaves the raw layer', () => {
  it('no response body contains any raw PII string', async () => {
    const pii = new Set<string>();
    for (const spec of SCENARIO_SPECS) for (const s of collectRawPii(generateRaw(spec))) pii.add(s);
    expect(pii.size).toBeGreaterThan(100);
    // sanity: the raw layer really does hold PII in complaint text
    const raw = generateRaw(SCENARIO_SPECS[0]);
    expect(raw.complaints.find((c) => c.caseId === 'CMP-48213')!.body).toContain(raw.complaints.find((c) => c.caseId === 'CMP-48213')!.customerPhone);

    const bodies: string[] = [];
    const grab = async (r: request.Test) => {
      const res = await r;
      bodies.push(res.text ?? '');
      return res;
    };
    await grab(request(app).get('/api/health'));
    await grab(request(app).get('/api/scenarios'));
    for (const spec of SCENARIO_SPECS) {
      await grab(request(app).get(`/api/scenarios/${spec.id}/investigation`));
      const page = await grab(request(app).get(`/api/scenarios/${spec.id}/complaints?limit=200`));
      for (const c of (page.body as ComplaintPage).items) {
        await grab(request(app).get(`/api/scenarios/${spec.id}/complaints/${c.id}/evidence`));
      }
    }
    const crp = await grab(request(app).post('/api/scenarios/balanced-crews/change-request-previews'));
    await grab(request(app).post('/api/change-requests').send({ previewId: crp.body.previewId, scenarioId: 'balanced-crews', confirm: true }));
    const fop = await grab(request(app).post('/api/scenarios/one-crew-dominates/field-ops-previews'));
    await grab(request(app).post('/api/field-ops-requests').send({ previewId: fop.body.previewId, scenarioId: 'one-crew-dominates', confirm: true }));
    await grab(request(app).get('/api/change-requests'));
    await grab(request(app).get('/api/field-ops-requests'));
    await grab(request(app).get('/api/audit'));

    const all = bodies.join('\n');
    expect(all.length).toBeGreaterThan(10_000);
    const leaked = [...pii].filter((s) => all.includes(s));
    expect(leaked).toEqual([]);
    // no email addresses or phone numbers of any shape
    expect(all).not.toMatch(/@mail\.example\.test/);
    expect(all).not.toMatch(/\(555\)/);
  });
});

describe('analytics: link coverage', () => {
  it('counts every complaint chain by step; missing build/revision links match the evidence drawer', async () => {
    const r = (await request(app).get('/api/scenarios/balanced-crews/analytics').expect(200)).body;
    expect(r.totalComplaints).toBe(140);
    expect(r.steps.map((s: { step: string }) => s.step)).toEqual(['complaint_to_home', 'home_to_installed_panel', 'panel_to_build_record', 'build_to_plm_revision', 'release_to_drawing', 'field_changes_after_install']);
    for (const s of r.steps) expect(Object.values(s.counts as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(140);
    expect(r).toMatchObject({ missingBuildLink: 47, missingRevisionLink: 25, inferredRevisionLink: 22, missingBuildOrRevision: 47, conflictingRevision: 0, missingDrawingLink: 0 });
    const ex = (await request(app).get(`/api/scenarios/balanced-crews/complaints/${r.examples.missingBuild[0]}/evidence`).expect(200)).body;
    expect(ex.links.find((l: { step: string }) => l.step === 'panel_to_build_record').status).toBe('missing');
    await request(app).get('/api/scenarios/nope/analytics').expect(404);
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { resetState, setRealNow } from '../src/state';
import type { ChangeRequestDraft, ChangeRequestPreview, FieldOpsPreview } from '../src/types';
import { listening } from './listening';

const app = await listening(createApp());

beforeEach(() => {
  resetState();
  setRealNow(() => Date.now());
});

async function crPreview(user = 'pm.alex') {
  return (await request(app).post('/api/scenarios/balanced-crews/change-request-previews').set('X-Demo-User', user).expect(201)).body as ChangeRequestPreview;
}
function confirmCr(previewId: string, scenarioId: string, user = 'pm.alex') {
  return request(app).post('/api/change-requests').set('X-Demo-User', user).send({ previewId, scenarioId, confirm: true });
}

describe('only the person who created a preview can confirm it', () => {
  it('a different (simulated) user gets 403 and nothing is written', async () => {
    const p = await crPreview('pm.alex');
    expect(p.createdBy).toBe('pm.alex');
    const r = await confirmCr(p.previewId, 'balanced-crews', 'pm.sam').expect(403);
    expect(r.body.error.code).toBe('not_preview_owner');
    expect((await request(app).get('/api/change-requests')).body).toHaveLength(0);
    // the owner can still confirm afterwards
    await confirmCr(p.previewId, 'balanced-crews', 'pm.alex').expect(201);
  });

  it('a different user cannot use replay to read a record someone else confirmed', async () => {
    const p = await crPreview('pm.alex');
    await confirmCr(p.previewId, 'balanced-crews').expect(201);
    const r = await confirmCr(p.previewId, 'balanced-crews', 'pm.sam').expect(403);
    expect(r.body.error.code).toBe('not_preview_owner');
    expect(JSON.stringify(r.body)).not.toContain('ECR-DRAFT');
  });

  it('an unlisted identity can neither create nor confirm', async () => {
    await request(app).post('/api/scenarios/balanced-crews/change-request-previews').set('X-Demo-User', 'eve.contractor').expect(403);
    const p = await crPreview();
    const r = await confirmCr(p.previewId, 'balanced-crews', 'eve.contractor').expect(403);
    expect(r.body.error.code).toBe('unknown_demo_user');
  });
});

describe('only in the same scenario', () => {
  it('confirming a preview under another scenario is refused with a fresh-preview message', async () => {
    const p = await crPreview();
    const r = await confirmCr(p.previewId, 'one-crew-dominates').expect(409);
    expect(r.body.error.code).toBe('scenario_mismatch');
    expect(r.body.error.message).toMatch(/Review a fresh preview/);
    expect((await request(app).get('/api/change-requests')).body).toHaveLength(0);
  });

  it('the scenario is required in the confirm body', async () => {
    const p = await crPreview();
    await request(app).post('/api/change-requests').send({ previewId: p.previewId, confirm: true }).expect(400);
  });

  it('field-ops previews follow the same rule', async () => {
    const p = (await request(app).post('/api/scenarios/one-crew-dominates/field-ops-previews').expect(201)).body as FieldOpsPreview;
    const r = await request(app).post('/api/field-ops-requests').send({ previewId: p.previewId, scenarioId: 'balanced-crews', confirm: true }).expect(409);
    expect(r.body.error.code).toBe('scenario_mismatch');
  });
});

describe('repeated confirmation creates one record', () => {
  it('a retry returns the same record with Idempotent-Replay, nothing new', async () => {
    const p = await crPreview();
    const first = (await confirmCr(p.previewId, 'balanced-crews').expect(201)).body as ChangeRequestDraft;
    const retry = await confirmCr(p.previewId, 'balanced-crews').expect(200);
    expect(retry.headers['idempotent-replay']).toBe('true');
    expect(retry.body).toEqual(first);
    expect(first.previewId).toBe(p.previewId);
    expect((await request(app).get('/api/change-requests')).body).toHaveLength(1);
  });

  it('five simultaneous confirms (a double-click storm) create exactly one record', async () => {
    const p = await crPreview();
    const results = await Promise.all(Array.from({ length: 5 }, () => confirmCr(p.previewId, 'balanced-crews')));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.id))).toEqual(new Set(['ECR-DRAFT-0001']));
    expect((await request(app).get('/api/change-requests')).body).toHaveLength(1);
  });
});

describe('a stale preview must be reviewed again', () => {
  it('evidence changed after the preview: 409 evidence_changed, then a fresh preview works', async () => {
    const p = await crPreview();
    const sync = (await request(app).post('/api/demo/scenarios/balanced-crews/simulate-sync').expect(200)).body;
    expect(sync.before).toBe(p.evidenceVersion);
    expect(sync.after).not.toBe(p.evidenceVersion);
    const r = await confirmCr(p.previewId, 'balanced-crews').expect(409);
    expect(r.body.error.code).toBe('evidence_changed');
    expect(r.body.error.message).toMatch(/Review a fresh preview/);
    expect((await request(app).get('/api/change-requests')).body).toHaveLength(0);
    const fresh = await crPreview();
    expect(fresh.evidenceVersion).toBe(sync.after);
    const d = (await confirmCr(fresh.previewId, 'balanced-crews').expect(201)).body as ChangeRequestDraft;
    expect(d.evidenceVersion).toBe(sync.after);
  });

  it('expired preview: 410 asks for a fresh one', async () => {
    const p = await crPreview();
    const t0 = Date.now();
    setRealNow(() => t0 + 11 * 60_000);
    const r = await confirmCr(p.previewId, 'balanced-crews').expect(410);
    expect(r.body.error.message).toMatch(/Review a fresh preview/);
  });

  it('a sync in another scenario does not invalidate this one', async () => {
    const p = await crPreview();
    await request(app).post('/api/demo/scenarios/one-crew-dominates/simulate-sync').expect(200);
    await confirmCr(p.previewId, 'balanced-crews').expect(201);
  });
});

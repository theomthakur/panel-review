import { Router, type Request, type Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import type { Actor, ApiError, AuditLog, Grade, Revision, ScenarioId, SessionMode } from './types';
import { AGENT_ID, DEFAULT_USER } from './config';
import { getCore, isScenarioId, listScenarios } from './data';
import { buildInvestigation } from './serving/investigation';
import { evidenceChain, listComplaints } from './serving/complaints';
import { linkCoverage } from './serving/analytics';
import {
  ActionError,
  changeRequestEligible,
  confirmChangeRequest,
  confirmFieldOps,
  createChangeRequestPreview,
  createFieldOpsPreview,
  fieldOpsEligible,
  takePreview,
} from './actions';
import { audit, auditLogNewestFirst } from './audit';
import { resetState, state } from './state';
import { currentTransport, freshnessFor, isReady, lastSyncRun, syncAll } from './sources/ingest';
import { DEMO_CASE_IDS, SOURCE_SYSTEMS, demoCases } from './sources/fixture-sources';
import { quickReply } from './ask/conversation';
import { askInvestigation } from './ask/agent';
import { demoIdentity } from './ask/identity';
import { resolveModel } from './ask/model';
import { OpenRouterError } from './ask/openrouter';

const USER_RE = /^[A-Za-z0-9._-]{1,64}$/;
const GRADES: Grade[] = ['verified', 'inferred', 'modified', 'unknown', 'conflicting'];
const MAX_LIMIT = 200;

export function userOf(req: Request): string {
  const h = req.header('X-Demo-User')?.trim();
  return h && USER_RE.test(h) ? h : DEFAULT_USER;
}

function actor(req: Request, mode: SessionMode): Actor {
  return { user: userOf(req), agent: AGENT_ID, mode };
}

function sendError(res: Response, status: number, code: string, message: string): void {
  const body: ApiError = { error: { code, message } };
  res.status(status).json(body);
}

function scenarioOr404(req: Request, res: Response): ScenarioId | null {
  const id = req.params.id;
  if (!isScenarioId(id)) {
    sendError(res, 404, 'scenario_not_found', `Unknown scenario: ${id}`);
    return null;
  }
  return id;
}

function parseIntParam(v: unknown, fallback: number): number | null {
  if (v === undefined || v === '') return fallback;
  if (typeof v !== 'string' || !/^\d+$/.test(v)) return null;
  return Number(v);
}

function parseConfirmBody(body: unknown): { previewId: string; scenarioId: ScenarioId } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'Body must be a JSON object { previewId, scenarioId, confirm: true }.' };
  const b = body as Record<string, unknown>;
  if (typeof b.previewId !== 'string' || b.previewId.length === 0) return { error: 'previewId is required.' };
  if (typeof b.scenarioId !== 'string' || !isScenarioId(b.scenarioId)) return { error: 'scenarioId is required and must be a known scenario.' };
  if (b.confirm !== true) return { error: 'confirm must be exactly true. Nothing was written.' };
  return { previewId: b.previewId, scenarioId: b.scenarioId };
}

/** Simulated identity: only listed demo users may create or confirm requests. */
function requireDemoUser(res: Response, user: string): boolean {
  if (demoIdentity(user)) return true;
  sendError(res, 403, 'unknown_demo_user', `${user} is not a listed demo user (identity is simulated). Nothing was written.`);
  return false;
}

/** Current evidence version and eligibility, used to re-check a preview at confirm time. */
function currentFor(kind: 'change_request' | 'field_ops', a: Actor) {
  return (sid: ScenarioId) => {
    const inv = buildInvestigation(sid, a);
    return { evidenceVersion: inv.evidenceVersion, eligible: kind === 'change_request' ? changeRequestEligible(inv) : fieldOpsEligible(inv) };
  };
}

export function buildRouter(): Router {
  const r = Router();

  r.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  // 200 once every source has a snapshot for every scenario (used by test runners).
  r.get('/ready', (_req, res) => {
    if (isReady()) return res.json({ ready: true });
    return sendError(res, 503, 'sources_not_ready', 'Waiting for the first successful sync of every source.');
  });

  r.get('/scenarios', (_req, res) => {
    res.json(listScenarios());
  });

  r.get('/scenarios/:id/investigation', (req, res) => {
    const id = scenarioOr404(req, res);
    if (!id) return;
    const a = actor(req, 'read_only_investigation');
    const inv = buildInvestigation(id, a);
    audit({
      user: a.user,
      agent: a.agent,
      mode: a.mode,
      action: 'read_investigation',
      target: `scenario:${id}`,
      decision: 'allowed',
      detail: `Outcome ${inv.decision.outcome}; failed checks: ${inv.decision.failedChecks.join(', ') || 'none'}; citations ${inv.narrative.citationCheck.status} (${inv.narrative.citationCheck.checked} checked).`,
    });
    res.json(inv);
  });

  r.get('/scenarios/:id/complaints', (req, res) => {
    const id = scenarioOr404(req, res);
    if (!id) return;
    const q = req.query;
    const grade = q.grade === undefined || q.grade === '' ? undefined : String(q.grade);
    const revision = q.revision === undefined || q.revision === '' ? undefined : String(q.revision);
    const crewId = q.crewId === undefined || q.crewId === '' ? undefined : String(q.crewId);
    if (grade && !GRADES.includes(grade as Grade)) return sendError(res, 400, 'bad_request', `Unknown grade: ${grade}`);
    if (revision && revision !== 'B' && revision !== 'C') return sendError(res, 400, 'bad_request', 'revision must be B or C');
    const { from, through, sort } = q;
    const validDate = (value: unknown): value is string => {
      if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(value);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    if ((from !== undefined && !validDate(from)) || (through !== undefined && !validDate(through))) {
      return sendError(res, 400, 'bad_request', 'Use valid YYYY-MM-DD dates for from and through.');
    }
    if (from && through && from > through) return sendError(res, 400, 'bad_request', 'Start date must be on or before end date.');
    if (sort !== undefined && sort !== 'newest' && sort !== 'oldest') {
      return sendError(res, 400, 'bad_request', 'Sort must be newest or oldest.');
    }
    const offset = parseIntParam(q.offset, 0);
    const limitRaw = parseIntParam(q.limit, 50);
    if (offset === null || limitRaw === null) return sendError(res, 400, 'bad_request', 'offset and limit must be non-negative integers');
    const limit = Math.min(limitRaw, MAX_LIMIT);
    res.json(listComplaints(getCore(id), { grade: grade as Grade | undefined, revision: revision as Revision | undefined, crewId, from, through, sort, offset, limit }));
  });

  r.get('/scenarios/:id/analytics', (req, res) => {
    const id = scenarioOr404(req, res);
    if (!id) return;
    const a = actor(req, 'read_only_investigation');
    res.json(linkCoverage(id, buildInvestigation(id, a).evidenceVersion));
  });

  r.get('/scenarios/:id/complaints/:complaintId/evidence', (req, res) => {
    const id = scenarioOr404(req, res);
    if (!id) return;
    const a = actor(req, 'read_only_investigation');
    const chain = evidenceChain(getCore(id), req.params.complaintId);
    if (!chain) {
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'read_evidence', target: `${id}/${req.params.complaintId}`, decision: 'denied', detail: 'Unknown complaint.' });
      return sendError(res, 404, 'complaint_not_found', `Unknown complaint: ${req.params.complaintId}`);
    }
    audit({
      user: a.user,
      agent: a.agent,
      mode: a.mode,
      action: 'read_evidence',
      target: `${id}/${chain.complaint.id}`,
      decision: 'allowed',
      detail: `Grade ${chain.grade}; ${chain.links.reduce((n, l) => n + l.records.length, 0)} source records returned, customer fields restricted.`,
    });
    res.json(chain);
  });

  // ---- sources: sync status, Sync now, demo controls (proxied to the source systems) ----
  async function overview(id: ScenarioId) {
    const t = currentTransport();
    const demoState = await t.admin.state().catch(() => null);
    const run = lastSyncRun();
    return {
      scenarioId: id,
      transport: t.kind,
      baseUrl: t.baseUrl,
      serverTime: new Date().toISOString(),
      sources: freshnessFor(id).map((s) => ({ ...s, endpoint: t.baseUrl ? `${t.baseUrl}/${s.sourceSystem}/${id}` : `in-process://${s.sourceSystem}/${id}` })),
      lastRun: run ? { startedAt: run.startedAt, finishedAt: run.finishedAt, ok: run.ok, failed: run.failed } : null,
      demo: demoState
        ? { missingBuild: demoState.missingBuild, outages: demoState.outages, cases: demoCases(id).map((c) => ({ ...c, active: (demoState.cases ?? []).includes(c.id) })) }
        : null,
    };
  }
  const scenarioParam = (req: Request): ScenarioId => {
    const q = String(req.query.scenarioId ?? req.body?.scenarioId ?? 'balanced-crews');
    return isScenarioId(q) ? q : 'balanced-crews';
  };

  r.get('/sources', async (req, res, next) => {
    try {
      res.json(await overview(scenarioParam(req)));
    } catch (e) {
      next(e);
    }
  });

  r.post('/sources/sync', async (req, res, next) => {
    try {
      const run = await syncAll();
      audit({
        user: userOf(req),
        agent: null,
        mode: 'read_only_investigation',
        action: 'sync_sources',
        target: 'all sources',
        decision: run.failed ? 'denied' : 'allowed',
        detail: run.failed
          ? `Sync finished with ${run.failed} failed pull(s); last good snapshots kept: ${[...new Set(run.failures.map((f) => `${f.system}: ${f.error}`))].join('; ')}`
          : `Sync finished: ${run.ok} pulls ok.`,
      });
      res.json(await overview(scenarioParam(req)));
    } catch (e) {
      next(e);
    }
  });

  r.post('/demo/sources/missing-build', async (req, res, next) => {
    try {
      if (typeof req.body?.removed !== 'boolean') return sendError(res, 400, 'bad_request', 'removed must be true or false.');
      const t = currentTransport();
      const st = await t.admin.state();
      const mb = st.missingBuild;
      await t.admin.setRecord('netsuite', mb.scenarioId, mb.buildId, req.body.removed);
      audit({ user: userOf(req), agent: null, mode: 'read_only_investigation', action: 'demo_source_record', target: `netsuite ${mb.buildId}`, decision: 'allowed', detail: `Demo: NetSuite build ${mb.buildId} (complaint ${mb.complaintId}) ${req.body.removed ? 'removed from' : 'restored to'} the source. Takes effect on the next sync.` });
      res.json(await overview(scenarioParam(req)));
    } catch (e) {
      next(e);
    }
  });

  // Design-trace demo cases: change the traced complaint's NetSuite or SolidWorks PDM record
  // at the mock source. Like every source change, nothing changes in the app until the next sync.
  r.post('/demo/sources/case', async (req, res, next) => {
    try {
      const { caseId, active } = req.body ?? {};
      if (!(DEMO_CASE_IDS as string[]).includes(caseId) || typeof active !== 'boolean') return sendError(res, 400, 'bad_request', `caseId must be one of ${DEMO_CASE_IDS.join(', ')}, and active true or false.`);
      await currentTransport().admin.setCase(caseId, active);
      const c = demoCases(scenarioParam(req)).find((x) => x.id === caseId)!;
      audit({ user: userOf(req), agent: null, mode: 'read_only_investigation', action: 'demo_source_case', target: `${c.system} ${c.recordId}`, decision: 'allowed', detail: `Demo: "${c.title}" ${active ? 'turned on' : 'turned off'} at the mock source (both scenarios). Takes effect on the next sync.` });
      res.json(await overview(scenarioParam(req)));
    } catch (e) {
      next(e);
    }
  });

  r.post('/demo/sources/outage', async (req, res, next) => {
    try {
      const { system, down } = req.body ?? {};
      if (!(SOURCE_SYSTEMS as string[]).includes(system) || typeof down !== 'boolean') return sendError(res, 400, 'bad_request', 'system and down are required.');
      await currentTransport().admin.setOutage(system, down);
      audit({ user: userOf(req), agent: null, mode: 'read_only_investigation', action: 'demo_source_outage', target: system, decision: 'allowed', detail: `Demo: ${system} API ${down ? 'outage started' : 'outage ended'}. Takes effect on the next sync.` });
      res.json(await overview(scenarioParam(req)));
    } catch (e) {
      next(e);
    }
  });

  // ---- demo: simulate new source records arriving (changes the evidence version) ----
  r.post('/demo/scenarios/:id/simulate-sync', (req, res) => {
    const id = scenarioOr404(req, res);
    if (!id) return;
    const before = buildInvestigation(id, actor(req, 'read_only_investigation')).evidenceVersion;
    state.evidenceSync[id] = (state.evidenceSync[id] ?? 0) + 1;
    const after = buildInvestigation(id, actor(req, 'read_only_investigation')).evidenceVersion;
    audit({ user: userOf(req), agent: null, mode: 'read_only_investigation', action: 'simulate_source_sync', target: id, decision: 'allowed', detail: `Demo: simulated a new source sync; evidence ${before} -> ${after}. Open previews made on ${before} need a fresh preview.` });
    res.json({ scenarioId: id, before, after });
  });

  // ---- ask the investigation (read-only tools, live model) ----
  r.get('/ask/status', (req, res) => {
    const user = userOf(req);
    const identity = demoIdentity(user) ?? { user, role: 'pm' as const, simulated: true as const, label: `Simulated demo identity: ${user}. Not allowed to ask.` };
    const { model, reason } = resolveModel();
    res.json({ available: !!model && !!demoIdentity(user), model: model?.id ?? null, live: model?.live ?? false, reason: demoIdentity(user) ? reason : `${user} is not allowed to ask.`, identity });
  });

  r.post('/scenarios/:id/ask', async (req, res, next) => {
    const id = scenarioOr404(req, res);
    if (!id) return;
    const user = userOf(req);
    const identity = demoIdentity(user);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!identity) {
      audit({ user, agent: AGENT_ID, mode: 'read_only_investigation', action: 'ask_investigation', target: id, decision: 'denied', detail: 'Unknown demo user; asking is limited to listed PM identities.' });
      return sendError(res, 403, 'forbidden', `${user} is not allowed to ask this investigation.`);
    }
    if (question.length === 0 || question.length > 500) return sendError(res, 400, 'bad_request', 'question must be 1 to 500 characters.');
    const rawHistory = body.history ?? [];
    const history = Array.isArray(rawHistory) ? rawHistory : null;
    if (
      !history || history.length > 6 ||
      !history.every((t) => t && typeof t.question === 'string' && typeof t.answer === 'string' && t.question.length >= 1 && t.question.length <= 500 && t.answer.length <= 4000)
    ) {
      return sendError(res, 400, 'bad_request', 'history must be at most 6 earlier turns of {question, answer} (question 1..500 chars, answer up to 4000).');
    }
    const reply = quickReply(question, history.length > 0);
    if (reply) {
      audit({
        user, agent: null, mode: 'read_only_investigation', action: 'ask_investigation', target: id,
        decision: reply.kind === 'boundary' ? 'denied' : 'allowed',
        detail: `Chat reply: ${reply.kind}. No model call or record access.`,
      });
      return res.json(reply);
    }
    const { model, reason } = resolveModel();
    if (!model) return sendError(res, 503, 'model_unavailable', reason ?? 'Model unavailable.');
    try {
      const answer = await askInvestigation({ model, scenarioId: id, question, identity, history: history as { question: string; answer: string }[] });
      if ('kind' in answer) {
        audit({
          user, agent: AGENT_ID, mode: 'read_only_investigation', action: 'ask_investigation', target: id,
          decision: answer.kind === 'boundary' ? 'denied' : 'allowed',
          detail: `Model classified a chat message as ${answer.kind}. No records retrieved.`,
        });
        return res.json(answer);
      }
      audit({
        user,
        agent: AGENT_ID,
        mode: 'read_only_investigation',
        action: 'ask_investigation',
        target: id,
        decision: 'allowed',
        detail: `Model ${answer.model}${answer.live ? '' : ' (scripted, not live)'}${history.length ? `; follow-up after ${history.length} turn(s)` : ''}; tools: ${answer.toolCalls.map((t) => t.name).join(', ') || 'none'}; citations ${answer.citationCheck.status} (${answer.citationCheck.checked}). Read-only; nothing written.`,
      });
      res.json(answer);
    } catch (e) {
      if (e instanceof OpenRouterError) {
        audit({ user, agent: AGENT_ID, mode: 'read_only_investigation', action: 'ask_investigation', target: id, decision: 'denied', detail: `OpenRouter error ${e.status || 'network'}.` });
        const hint =
          e.status === 401 ? ' Check OPENROUTER_API_KEY in app/.env.' : e.status === 402 ? ' The OpenRouter account needs credits.' : '';
        const status = e.status === 401 || e.status === 402 ? 503 : e.status === 429 ? 429 : 502;
        return sendError(res, status, 'model_error', `OpenRouter request failed (${e.status || 'network'}): ${e.message}.${hint}`);
      }
      if (e instanceof Anthropic.APIError) {
        audit({ user, agent: AGENT_ID, mode: 'read_only_investigation', action: 'ask_investigation', target: id, decision: 'denied', detail: `Model API error ${e.status ?? ''}.` });
        const status = e instanceof Anthropic.AuthenticationError ? 503 : e instanceof Anthropic.RateLimitError ? 429 : 502;
        return sendError(res, status, 'model_error', `The model request failed (${e.status ?? 'network'}): ${e.message}`);
      }
      next(e);
    }
  });

  // ---- change requests (separate change_request_session) ----
  r.post('/scenarios/:id/change-request-previews', (req, res) => {
    const id = scenarioOr404(req, res);
    if (!id) return;
    const a = actor(req, 'change_request_session');
    if (!requireDemoUser(res, a.user)) return;
    const inv = buildInvestigation(id, a);
    try {
      const p = createChangeRequestPreview(inv, a.user);
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'leave_read_only_investigation', target: id, decision: 'allowed', detail: 'PM left the read-only investigation and started a change-request session.' });
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'create_change_request_preview', target: `${id} -> ${p.previewId}`, decision: 'allowed', detail: `Draft ECR preview for ${p.payload.affectedItem} rev ${p.payload.currentRevision}.` });
      res.status(201).json(p);
    } catch (e) {
      handleActionError(e, res, () =>
        audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'create_change_request_preview', target: id, decision: 'denied', detail: (e as Error).message }),
      );
    }
  });

  r.post('/change-requests', (req, res) => {
    const a = actor(req, 'change_request_session');
    const body = parseConfirmBody(req.body);
    if ('error' in body) {
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'confirm_change_request', target: 'unknown', decision: 'denied', detail: body.error });
      return sendError(res, 400, 'bad_request', body.error);
    }
    if (!requireDemoUser(res, a.user)) return;
    try {
      const t = takePreview('change_request', { ...body, user: a.user }, currentFor('change_request', a));
      if (t.replay) {
        const existing = state.changeRequests.find((d) => d.id === t.recordId)!;
        audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'confirm_change_request', target: `${body.previewId} -> ${existing.id}`, decision: 'allowed', detail: `Repeat confirmation: returned the existing ${existing.id}; nothing new was created.` });
        res.setHeader('Idempotent-Replay', 'true');
        return res.status(200).json(existing);
      }
      const draft = confirmChangeRequest(t.rec, a.user);
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'confirm_change_request', target: `${body.previewId} -> ${draft.id}`, decision: 'allowed', detail: `Local demo record: draft ECR ${draft.id}, status ${draft.status}, evidence ${draft.evidenceVersion}. Nothing was sent to the PLM; not approved or released.` });
      res.status(201).json(draft);
    } catch (e) {
      handleActionError(e, res, () =>
        audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'confirm_change_request', target: body.previewId, decision: 'denied', detail: (e as Error).message }),
      );
    }
  });

  r.get('/change-requests', (_req, res) => {
    res.json(state.changeRequests);
  });

  // ---- field ops (separate field_ops_request_session) ----
  r.post('/scenarios/:id/field-ops-previews', (req, res) => {
    const id = scenarioOr404(req, res);
    if (!id) return;
    const a = actor(req, 'field_ops_request_session');
    if (!requireDemoUser(res, a.user)) return;
    const inv = buildInvestigation(id, a);
    try {
      const p = createFieldOpsPreview(inv, a.user);
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'leave_read_only_investigation', target: id, decision: 'allowed', detail: 'PM left the read-only investigation and started a field-ops request session.' });
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'create_field_ops_preview', target: `${id} -> ${p.previewId}`, decision: 'allowed', detail: `Installation check preview for ${p.payload.crewName} (${p.payload.region}).` });
      res.status(201).json(p);
    } catch (e) {
      handleActionError(e, res, () =>
        audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'create_field_ops_preview', target: id, decision: 'denied', detail: (e as Error).message }),
      );
    }
  });

  r.post('/field-ops-requests', (req, res) => {
    const a = actor(req, 'field_ops_request_session');
    const body = parseConfirmBody(req.body);
    if ('error' in body) {
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'confirm_field_ops_request', target: 'unknown', decision: 'denied', detail: body.error });
      return sendError(res, 400, 'bad_request', body.error);
    }
    if (!requireDemoUser(res, a.user)) return;
    try {
      const t = takePreview('field_ops', { ...body, user: a.user }, currentFor('field_ops', a));
      if (t.replay) {
        const existing = state.fieldOpsRequests.find((d) => d.id === t.recordId)!;
        audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'confirm_field_ops_request', target: `${body.previewId} -> ${existing.id}`, decision: 'allowed', detail: `Repeat confirmation: returned the existing ${existing.id}; nothing new was created.` });
        res.setHeader('Idempotent-Replay', 'true');
        return res.status(200).json(existing);
      }
      const created = confirmFieldOps(t.rec, a.user);
      audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'confirm_field_ops_request', target: `${body.previewId} -> ${created.id}`, decision: 'allowed', detail: `Local demo record: field-ops check ${created.id} for ${created.payload.crewName} (${created.payload.region}). Nothing was sent to a field operations queue.` });
      res.status(201).json(created);
    } catch (e) {
      handleActionError(e, res, () =>
        audit({ user: a.user, agent: a.agent, mode: a.mode, action: 'confirm_field_ops_request', target: body.previewId, decision: 'denied', detail: (e as Error).message }),
      );
    }
  });

  r.get('/field-ops-requests', (_req, res) => {
    res.json(state.fieldOpsRequests);
  });

  r.get('/audit', (_req, res) => {
    const body: AuditLog = { entries: auditLogNewestFirst() };
    res.json(body);
  });

  r.post('/reset', (_req, res) => {
    resetState();
    res.status(204).end();
  });

  r.use((req, res) => sendError(res, 404, 'not_found', `No route: ${req.method} ${req.baseUrl}${req.path}`));

  return r;
}

function handleActionError(e: unknown, res: Response, onDenied: () => void): void {
  if (e instanceof ActionError) {
    onDenied();
    sendError(res, e.status, e.code, e.message);
    return;
  }
  throw e;
}

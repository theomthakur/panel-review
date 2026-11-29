// In-memory stand-in for the Express server, following the rules in app/CONTRACT.md.
// Loaded only when VITE_USE_MOCKS=true.
import { ApiRequestError, type ApiClient } from '../api/client';
import type {
  AuditEntry,
  ChangeRequestDraft,
  ChangeRequestPreview,
  ConfirmBody,
  FieldOpsPreview,
  FieldOpsRequest,
  ScenarioId,
  SessionMode,
} from '../api/types';
import { AGENT, NOW, USER, buildEvidence, complaintsByScenario, investigations, scenarios, toSummary } from './fixtures';

const PREVIEW_TTL_MS = 10 * 60 * 1000;

interface State {
  seq: { audit: number; preview: number; ecr: number; foc: number; tick: number };
  audit: AuditEntry[];
  crPreviews: Map<string, { preview: ChangeRequestPreview; used: boolean }>;
  foPreviews: Map<string, { preview: FieldOpsPreview; used: boolean }>;
  drafts: ChangeRequestDraft[];
  requests: FieldOpsRequest[];
}

const fresh = (): State => ({
  seq: { audit: 0, preview: 0, ecr: 0, foc: 0, tick: 0 },
  audit: [],
  crPreviews: new Map(),
  foPreviews: new Map(),
  drafts: [],
  requests: [],
});

let state = fresh();

// Fixed clock that advances one second per event so ordering is visible.
function now(): string {
  state.seq.tick += 1;
  return new Date(Date.parse(NOW) + state.seq.tick * 1000).toISOString();
}

function audit(action: string, target: string, decision: 'allowed' | 'denied', detail: string, mode: SessionMode = 'read_only_investigation') {
  state.seq.audit += 1;
  state.audit.unshift({
    id: `AUD-${String(state.seq.audit).padStart(4, '0')}`,
    at: now(),
    user: USER,
    agent: AGENT,
    mode,
    action,
    target,
    decision,
    detail,
  });
}

const delay = <T>(v: T): Promise<T> => new Promise((r) => setTimeout(() => r(structuredClone(v)), 120));
const fail = (status: number, code: string, message: string): Promise<never> =>
  new Promise((_, rej) => setTimeout(() => rej(new ApiRequestError(status, code, message)), 120));

function scenarioOr404(id: string): ScenarioId | null {
  return scenarios.some((s) => s.id === id) ? (id as ScenarioId) : null;
}

const NEXT_STEPS = [
  'Engineering triage: the design engineering owner accepts or rejects this draft.',
  'Impact analysis: cost and supplier impact (NetSuite), panels in WIP and homes in flight, code/certification, field assembly (Procore).',
  'Approval by named approvers in the PLM workflow (design engineering, manufacturing engineering, quality); requester ≠ approver.',
  'Release in the PLM with an effectivity (date or serial range).',
  'PLM → NetSuite release connection still to verify; until then the NetSuite BOM update stays a controlled manual step.',
];

export const mockApi: ApiClient = {
  listScenarios: () => delay(scenarios),

  getInvestigation(id) {
    const s = scenarioOr404(id);
    if (!s) return fail(404, 'not_found', `Unknown scenario ${id}`);
    audit('read_investigation', s, 'allowed', 'Read investigation report');
    return delay(investigations[s]);
  },

  listComplaints(id, q) {
    const s = scenarioOr404(id);
    if (!s) return fail(404, 'not_found', `Unknown scenario ${id}`);
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const offset = Math.max(q.offset ?? 0, 0);
    const all = complaintsByScenario[s]
      .filter((c) => !q.grade || c.grade === q.grade)
      .filter((c) => !q.crewId || c.crewId === q.crewId)
      .filter((c) => !q.revision || c.revision === q.revision)
      .filter((c) => !q.from || c.receivedAt.slice(0, 10) >= q.from)
      .filter((c) => !q.through || c.receivedAt.slice(0, 10) <= q.through)
      .sort((a, b) => {
        if (!q.sort) return a.id.localeCompare(b.id);
        const byDate = Date.parse(a.receivedAt) - Date.parse(b.receivedAt);
        return (q.sort === 'oldest' ? byDate : -byDate) || a.id.localeCompare(b.id);
      });
    return delay({ items: all.slice(offset, offset + limit).map(toSummary), total: all.length, offset, limit });
  },

  getEvidence(id, complaintId) {
    const s = scenarioOr404(id);
    if (!s) return fail(404, 'not_found', `Unknown scenario ${id}`);
    const c = complaintsByScenario[s].find((x) => x.id === complaintId);
    if (!c) return fail(404, 'not_found', `Unknown complaint ${complaintId}`);
    audit('read_evidence', `${s}/${complaintId}`, 'allowed', `Read evidence chain (${c.grade})`);
    return delay(buildEvidence(c));
  },

  createChangeRequestPreview(id) {
    const s = scenarioOr404(id);
    if (!s) return fail(404, 'not_found', `Unknown scenario ${id}`);
    const inv = investigations[s];
    if (inv.decision.outcome !== 'engineering_review_candidate') {
      audit('create_change_request_preview', s, 'denied', 'Decision is not engineering_review_candidate', 'change_request_session');
      return fail(409, 'not_eligible', 'A draft change request is not available: the comparison is inconclusive.');
    }
    state.seq.preview += 1;
    const previewId = `PRV-${String(state.seq.preview).padStart(4, '0')}`;
    const preview: ChangeRequestPreview = {
      previewId,
      scenarioId: s,
      createdBy: USER,
      evidenceVersion: 'ev-mock',
      expiresAt: new Date(Date.parse(NOW) + state.seq.tick * 1000 + PREVIEW_TTL_MS).toISOString(),
      willCreateIn: 'PLM',
      note: 'Confirming creates a draft engineering change request in the PLM. The agent cannot approve or release it; engineering triage decides.',
      payload: {
        requestType: 'engineering_change_request',
        status: 'draft',
        title: 'Review WP-210 rev C wall-panel leak rate',
        affectedItem: 'WP-210',
        currentRevision: 'C',
        summary:
          'Verified leak rate is 41 of 180 rev C homes (23%) vs 9 of 210 rev B homes (4%). The gap holds within all three crews. This is an association, not a cause; engineering should check what else changed with rev C.',
        evidence: {
          headline: '41/180 rev C homes (23%) vs 9/210 rev B homes (4%)',
          checks: inv.checks.map((c) => ({ id: c.id, status: c.status })),
          citations: inv.narrative.citations,
        },
        requestedBy: USER,
        draftedBy: AGENT,
      },
    };
    state.crPreviews.set(previewId, { preview, used: false });
    audit('create_change_request_preview', s, 'allowed', `Preview ${previewId}`, 'change_request_session');
    return delay(preview);
  },

  confirmChangeRequest(body: ConfirmBody) {
    if (!body || body.confirm !== true || !body.previewId) return fail(400, 'bad_request', 'Body must be { previewId, confirm: true }');
    const entry = state.crPreviews.get(body.previewId);
    if (!entry) return fail(404, 'not_found', `Unknown preview ${body.previewId}`);
    if (entry.used) {
      audit('confirm_change_request', body.previewId, 'denied', 'Preview already used', 'change_request_session');
      return fail(409, 'preview_used', 'This preview has already been confirmed. Prepare a new one.');
    }
    entry.used = true;
    state.seq.ecr += 1;
    const id = `ECR-DRAFT-${String(state.seq.ecr).padStart(4, '0')}`;
    const draft: ChangeRequestDraft = {
      id,
      status: 'draft_awaiting_engineering_triage',
      plmUrl: `https://plm.example.test/changes/${id}`,
      createdAt: now(),
      createdBy: USER,
      draftedBy: AGENT,
      payload: entry.preview.payload,
      nextSteps: NEXT_STEPS,
      previewId: body.previewId,
      evidenceVersion: 'ev-mock',
      recordScope: 'local_demo',
      recordNote: 'Local demo record (mock API). Nothing was sent to the PLM; the link is synthetic.',
    };
    state.drafts.push(draft);
    audit('confirm_change_request', id, 'allowed', `Created draft from ${body.previewId}`, 'change_request_session');
    return delay(draft);
  },

  listChangeRequests: () => delay(state.drafts),

  createFieldOpsPreview(id) {
    const s = scenarioOr404(id);
    if (!s) return fail(404, 'not_found', `Unknown scenario ${id}`);
    const inv = investigations[s];
    const t = inv.decision.fieldOpsTarget;
    if (inv.decision.nextStep !== 'field_ops_check' || !t) {
      audit('create_field_ops_preview', s, 'denied', 'Next step is not field_ops_check', 'field_ops_request_session');
      return fail(409, 'not_eligible', 'A field-ops check is not the recommended next step for this scenario.');
    }
    state.seq.preview += 1;
    const previewId = `PRV-${String(state.seq.preview).padStart(4, '0')}`;
    const preview: FieldOpsPreview = {
      previewId,
      scenarioId: s,
      createdBy: USER,
      evidenceVersion: 'ev-mock',
      expiresAt: new Date(Date.parse(NOW) + state.seq.tick * 1000 + PREVIEW_TTL_MS).toISOString(),
      willCreateIn: 'Field operations queue',
      note: 'Confirming opens an installation-check request for field operations. It is a request to check installation and local conditions, not a finding about the crew.',
      payload: {
        requestType: 'field_ops_installation_check',
        title: `Check WP-210 wall-panel installation on ${t.crewName} (${t.region}) homes`,
        crewId: t.crewId,
        crewName: t.crewName,
        region: t.region,
        homesInScope: t.verifiedHomes,
        leakHomes: t.leakHomes,
        reason:
          'The rev C vs rev B comparison is inconclusive. Within this crew leak rates are similar on both revisions, so field operations should check installation and local conditions in the region.',
        evidence: {
          headline: '41/180 rev C homes (23%) vs 9/210 rev B homes (4%)',
          failedChecks: inv.decision.failedChecks,
          citations: inv.narrative.citations,
        },
        requestedBy: USER,
      },
    };
    state.foPreviews.set(previewId, { preview, used: false });
    audit('create_field_ops_preview', s, 'allowed', `Preview ${previewId}`, 'field_ops_request_session');
    return delay(preview);
  },

  confirmFieldOps(body: ConfirmBody) {
    if (!body || body.confirm !== true || !body.previewId) return fail(400, 'bad_request', 'Body must be { previewId, confirm: true }');
    const entry = state.foPreviews.get(body.previewId);
    if (!entry) return fail(404, 'not_found', `Unknown preview ${body.previewId}`);
    if (entry.used) return fail(409, 'preview_used', 'This preview has already been confirmed. Prepare a new one.');
    entry.used = true;
    state.seq.foc += 1;
    const id = `FOC-${String(state.seq.foc).padStart(4, '0')}`;
    const req: FieldOpsRequest = { id, status: 'open', createdAt: now(), createdBy: USER, payload: entry.preview.payload,
      previewId: body.previewId,
      evidenceVersion: 'ev-mock',
      recordScope: 'local_demo',
      recordNote: 'Local demo record (mock API). Nothing was sent to a field operations queue.',
    };
    state.requests.push(req);
    audit('confirm_field_ops_request', id, 'allowed', `Created request from ${body.previewId}`, 'field_ops_request_session');
    return delay(req);
  },

  listFieldOpsRequests: () => delay(state.requests),

  getAudit: () => delay({ entries: state.audit }),

  reset() {
    state = fresh();
    return delay(undefined);
  },
  askStatus: async () => ({
    available: false,
    model: null,
    live: false,
    reason: 'Mock API: the live model only runs against the real server.',
    identity: { user: USER, role: 'pm', simulated: true, label: `Simulated demo identity: ${USER} (PM). No real sign-in.` },
  }),
  ask: async () => {
    throw new ApiRequestError(503, 'model_unavailable', 'Mock API: the live model only runs against the real server.');
  },
  getLinkCoverage: async () => {
    throw new ApiRequestError(503, 'mock_only', 'Mock API: link coverage runs only against the real server.');
  },
  getSources: async () => {
    throw new ApiRequestError(503, 'mock_only', 'Mock API: source sync runs only against the real server.');
  },
  syncSources: async () => {
    throw new ApiRequestError(503, 'mock_only', 'Mock API: source sync runs only against the real server.');
  },
  demoMissingBuild: async () => {
    throw new ApiRequestError(503, 'mock_only', 'Mock API: demo controls run only against the real server.');
  },
  demoCase: async () => {
    throw new ApiRequestError(503, 'mock_only', 'Mock API: demo controls run only against the real server.');
  },
  demoOutage: async () => {
    throw new ApiRequestError(503, 'mock_only', 'Mock API: demo controls run only against the real server.');
  },
};

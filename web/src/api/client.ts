import type {
  ApiError,
  AskAnswer,
  AskStatus,
  AskTurn,
  DemoCaseId,
  LinkCoverage,
  SourcesOverview,
  SourceSystem,
  AuditLog,
  ChangeRequestDraft,
  ChangeRequestPreview,
  ComplaintPage,
  ConfirmBody,
  EvidenceChain,
  FieldOpsPreview,
  FieldOpsRequest,
  Grade,
  Investigation,
  Revision,
  ScenarioId,
  ScenarioSummary,
} from './types';

export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface ComplaintQuery {
  grade?: Grade | '';
  crewId?: string;
  revision?: Revision | '';
  from?: string;
  through?: string;
  sort?: 'newest' | 'oldest';
  offset?: number;
  limit?: number;
}

export interface ApiClient {
  listScenarios(): Promise<ScenarioSummary[]>;
  getInvestigation(id: ScenarioId): Promise<Investigation>;
  listComplaints(id: ScenarioId, q: ComplaintQuery): Promise<ComplaintPage>;
  getEvidence(id: ScenarioId, complaintId: string): Promise<EvidenceChain>;
  createChangeRequestPreview(id: ScenarioId): Promise<ChangeRequestPreview>;
  confirmChangeRequest(body: ConfirmBody): Promise<ChangeRequestDraft>;
  listChangeRequests(): Promise<ChangeRequestDraft[]>;
  createFieldOpsPreview(id: ScenarioId): Promise<FieldOpsPreview>;
  confirmFieldOps(body: ConfirmBody): Promise<FieldOpsRequest>;
  listFieldOpsRequests(): Promise<FieldOpsRequest[]>;
  getAudit(): Promise<AuditLog>;
  reset(): Promise<void>;
  askStatus(): Promise<AskStatus>;
  getSources(id: ScenarioId): Promise<SourcesOverview>;
  syncSources(id: ScenarioId): Promise<SourcesOverview>;
  demoMissingBuild(id: ScenarioId, removed: boolean): Promise<SourcesOverview>;
  demoOutage(id: ScenarioId, system: SourceSystem, down: boolean): Promise<SourcesOverview>;
  demoCase(id: ScenarioId, caseId: DemoCaseId, active: boolean): Promise<SourcesOverview>;
  ask(id: ScenarioId, question: string, history?: AskTurn[]): Promise<AskAnswer>;
  getLinkCoverage(id: ScenarioId): Promise<LinkCoverage>;
}

export const DEMO_USER = 'pm.alex';

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'X-Demo-User': DEMO_USER,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiRequestError(0, 'network_error', 'Could not reach the API at /api. Is the server running on port 3001?');
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let json: unknown = undefined;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
  }
  if (!res.ok) {
    const err = (json as ApiError | undefined)?.error;
    if (res.status === 401 && err?.code === 'demo_access_required') window.location.replace('/');
    throw new ApiRequestError(res.status, err?.code ?? 'http_error', err?.message ?? `Request failed with HTTP ${res.status}`);
  }
  return json as T;
}

function qs(q: ComplaintQuery): string {
  const p = new URLSearchParams();
  if (q.grade) p.set('grade', q.grade);
  if (q.crewId) p.set('crewId', q.crewId);
  if (q.revision) p.set('revision', q.revision);
  if (q.from) p.set('from', q.from);
  if (q.through) p.set('through', q.through);
  if (q.sort) p.set('sort', q.sort);
  p.set('offset', String(q.offset ?? 0));
  p.set('limit', String(q.limit ?? 50));
  return p.toString();
}

const httpClient: ApiClient = {
  listScenarios: () => request('GET', '/scenarios'),
  getInvestigation: (id) => request('GET', `/scenarios/${id}/investigation`),
  listComplaints: (id, q) => request('GET', `/scenarios/${id}/complaints?${qs(q)}`),
  getEvidence: (id, cid) => request('GET', `/scenarios/${id}/complaints/${encodeURIComponent(cid)}/evidence`),
  createChangeRequestPreview: (id) => request('POST', `/scenarios/${id}/change-request-previews`, {}),
  confirmChangeRequest: (body) => request('POST', '/change-requests', body),
  listChangeRequests: () => request('GET', '/change-requests'),
  createFieldOpsPreview: (id) => request('POST', `/scenarios/${id}/field-ops-previews`, {}),
  confirmFieldOps: (body) => request('POST', '/field-ops-requests', body),
  listFieldOpsRequests: () => request('GET', '/field-ops-requests'),
  getAudit: () => request('GET', '/audit'),
  reset: () => request('POST', '/reset'),
  askStatus: () => request('GET', '/ask/status'),
  getSources: (id) => request('GET', `/sources?scenarioId=${id}`),
  syncSources: (id) => request('POST', '/sources/sync', { scenarioId: id }),
  demoMissingBuild: (id, removed) => request('POST', '/demo/sources/missing-build', { scenarioId: id, removed }),
  demoOutage: (id, system, down) => request('POST', '/demo/sources/outage', { scenarioId: id, system, down }),
  demoCase: (id, caseId, active) => request('POST', '/demo/sources/case', { scenarioId: id, caseId, active }),
  ask: (id, question, history) => request('POST', `/scenarios/${id}/ask`, { question, ...(history?.length ? { history } : {}) }),
  getLinkCoverage: (id) => request('GET', `/scenarios/${id}/analytics`),
};

export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true';

let clientPromise: Promise<ApiClient> | null = null;

/** Returns the real HTTP client, or the in-memory mock when VITE_USE_MOCKS=true. */
export function getApi(): Promise<ApiClient> {
  if (!clientPromise) {
    clientPromise = USE_MOCKS
      ? import('../mocks/mockApi').then((m) => m.mockApi)
      : Promise.resolve(httpClient);
  }
  return clientPromise;
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiRequestError) return e.status ? `${e.message} (HTTP ${e.status}, ${e.code})` : e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

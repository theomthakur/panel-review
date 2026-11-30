// Shared API contract for the Veev leak-investigation demo.
// Types only. Both server/ and web/ import from here with `import type`.
// See ../CONTRACT.md for endpoints, rules and the exact synthetic data spec.

export type ScenarioId = 'balanced-crews' | 'one-crew-dominates';
export type Revision = 'B' | 'C';
export type Grade = 'verified' | 'inferred' | 'modified' | 'unknown' | 'conflicting';
// 'plm' is Arena PLM (released designs, parts lists, change orders); 'pdm' is SolidWorks PDM
// (drawing files and the file version linked to each Arena release). Both are mock sources.
export type SourceSystem = 'complaints' | 'procore' | 'netsuite' | 'plm' | 'pdm' | 'sheets';
export type CheckId =
  | 'coverage'
  | 'concentration'
  | 'overlap'
  | 'missing_like_verified'
  | 'gap_within_groups';
export type Outcome = 'engineering_review_candidate' | 'inconclusive';
export type NextStep = 'draft_change_request' | 'field_ops_check';
export type SessionMode = 'read_only_investigation' | 'change_request_session' | 'field_ops_request_session';

export interface ApiError {
  error: { code: string; message: string };
}

export interface ScenarioSummary {
  id: ScenarioId;
  name: string;
  description: string;
}

export interface Actor {
  user: string; // e.g. "pm.alex"
  agent: string; // e.g. "agent:leak-investigator"
  mode: SessionMode;
}

export interface SourceRef {
  sourceSystem: SourceSystem;
  sourceId: string;
  url: string; // synthetic, *.example.test
  version: string; // e.g. "v3"
  fetchedAt: string; // ISO
}

export interface SourceRecord extends SourceRef {
  summary: string; // one line, already masked
}

// This app's last pull of one source (real wall-clock times). A failed pull keeps the
// last good snapshot: lastSuccessAt / recordCount / dataAsOf then describe that snapshot.
export interface SourceSyncStatus {
  ok: boolean; // did the latest attempt succeed?
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  error: string | null;
  recordCount: number | null;
  dataAsOf: string | null; // when the source's own data was current
  snapshotHash: string | null;
}

export interface SourceFreshness {
  sourceSystem: SourceSystem;
  label: string; // "Complaints system", "Procore", ...
  lastSyncedAt: string; // ISO: when the source's data was current (data as of)
  freshnessTargetMinutes: number;
  stale: boolean; // behind its target, or the latest sync failed
  sync?: SourceSyncStatus | null; // null before the first attempt
}

// GET /api/sources?scenarioId=  POST /api/sources/sync
export interface SourcesOverview {
  scenarioId: ScenarioId;
  transport: 'http' | 'in-process';
  baseUrl: string | null;
  serverTime: string; // real clock, for "x minutes ago"
  sources: (SourceFreshness & { endpoint: string | null })[];
  lastRun: { startedAt: string; finishedAt: string; ok: number; failed: number } | null;
  demo: {
    missingBuild: { scenarioId: ScenarioId; complaintId: string; serial: string; buildId: string; removed: boolean };
    outages: SourceSystem[];
    cases: DemoCase[]; // design-trace cases; each applies to both scenarios on the next sync
  };
}

// A demo change to the mock source data behind the traced complaint. Nothing changes in
// the app until the next sync.
export type DemoCaseId = 'revision-conflict' | 'missing-drawing';
export interface DemoCase {
  id: DemoCaseId;
  title: string; // "Factory revision doesn't match Arena"
  description: string; // one sentence: what changes at the source
  system: SourceSystem; // the source the change is made in
  recordId: string; // the source record that changes (for this scenario)
  complaintId: string; // the complaint whose trace shows it
  active: boolean; // set at the source (takes effect on the next sync)
}

export interface RateCell {
  leakHomes: number;
  verifiedHomes: number;
  rate: number | null; // leakHomes / verifiedHomes, 0..1; null when verifiedHomes = 0
}

export interface CrewRow {
  crewId: string;
  crewName: string;
  region: string;
  revC: RateCell;
  revB: RateCell;
  comparable: boolean; // >= minHomesPerRevisionPerCrew verified homes on BOTH revisions
  gapPoints: number | null; // (revC.rate - revB.rate) * 100, null if either rate null
  shareOfVerifiedRevC: number; // 0..1
  shareOfVerifiedRevB: number; // 0..1
}

export interface Coverage {
  totalComplaints: number;
  byGrade: Record<Grade, number>;
  verifiedShare: number; // 0..1
  verifiedComplaintHomes: number; // homes behind the verified complaints
  checkpoint: number; // 0.5
  passed: boolean;
}

export interface ComplaintMixRow {
  crewId: string;
  crewName: string;
  verifiedComplaints: number;
  unverifiedComplaints: number; // inferred + modified + unknown + conflicting
  verifiedShare: number; // of all verified complaints, 0..1
  unverifiedShare: number; // of all unverified complaints, 0..1
}

// What a check does to the decision:
// - 'none': it passed.
// - 'blocks': it failed and, on its own, blocks naming a revision.
// - 'context': it failed but rests on too little data to block or support on its own
//   (the within-crew gap when fewer than minComparableCrews crews qualify).
export type CheckEffect = 'none' | 'blocks' | 'context';

export interface CheckBasis {
  qualifyingCrews: number;
  crewNames: string[]; // e.g. ["Crew 3"]
  note: string; // e.g. "Based on 1 qualifying crew (Crew 3) ..."
}

export interface CheckResult {
  id: CheckId;
  label: string;
  status: 'pass' | 'fail';
  effect: CheckEffect;
  basis: CheckBasis | null; // set for gap_within_groups
  summary: string; // one sentence for the PM
  metric: number;
  threshold: number;
  details: string[];
}

export interface FieldOpsTarget {
  crewId: string;
  crewName: string;
  region: string;
  verifiedHomes: number;
  leakHomes: number;
}

export interface Decision {
  outcome: Outcome;
  failedChecks: CheckId[];
  blockingChecks: CheckId[]; // failed checks with effect 'blocks'
  contextChecks: CheckId[]; // failed checks with effect 'context'
  nextStep: NextStep;
  candidateRevision: Revision | null; // "C" only when outcome is engineering_review_candidate
  fieldOpsTarget: FieldOpsTarget | null; // only when nextStep is field_ops_check
}

export interface Citation {
  id: string; // "c1"
  label: string;
  source: SourceRef;
}

export interface Narrative {
  paragraphs: string[]; // may contain markers like "[c1]"
  citations: Citation[];
  citationCheck: { status: 'passed' | 'failed'; checked: number; unresolved: string[] };
  generatedBy: 'deterministic-template';
}

export interface Thresholds {
  coverageCheckpoint: number; // 0.5
  maxCrewShare: number; // 0.5
  minHomesPerRevisionPerCrew: number; // 20
  minComparableCrews: number; // 2
  maxMixDistance: number; // 0.2 (total variation distance)
  minWithinCrewGapFraction: number; // 0.5
}

export interface Investigation {
  scenarioId: ScenarioId;
  question: string;
  generatedAt: string;
  actor: Actor;
  sources: SourceFreshness[];
  coverage: Coverage;
  headline: { revC: RateCell; revB: RateCell; gapPoints: number };
  crews: CrewRow[];
  complaintMix: ComplaintMixRow[];
  checks: CheckResult[]; // always 5, in CheckId order above
  decision: Decision;
  narrative: Narrative;
  thresholds: Thresholds;
  // The complaint the evidence panel follows from Procore back to the SolidWorks drawing.
  traceComplaintId: string;
  // Fingerprint of everything the decision rests on (rates, checks, coverage, sources,
  // source-sync counter). A preview made on one version can't be confirmed on another.
  evidenceVersion: string;
}

// GET /api/scenarios/:id/analytics -> LinkCoverage
// Every complaint's evidence chain, counted by step and link status. Computed by the
// server from the same chains the evidence drawer shows.
export interface LinkStepCount {
  step: LinkStep;
  label: string;
  counts: Record<EvidenceLink['status'], number>;
}

export interface LinkCoverage {
  scenarioId: ScenarioId;
  evidenceVersion: string;
  computedAt: string;
  totalComplaints: number;
  steps: LinkStepCount[]; // always 6, in LinkStep order
  missingBuildLink: number; // panel_to_build_record missing or conflicting
  missingRevisionLink: number; // build_to_plm_revision missing or conflicting
  conflictingRevision: number; // build_to_plm_revision conflicting (NetSuite and Arena disagree)
  // Revision verified to an Arena release, but no SolidWorks PDM drawing is linked to it.
  // Counted separately: these complaints still count as verified.
  missingDrawingLink: number;
  inferredRevisionLink: number; // revision inferred, not linked through a build
  missingBuildOrRevision: number; // either of the two above (missing or conflicting)
  examples: { missingBuild: string[]; missingRevision: string[]; missingDrawing: string[] }; // up to 5 complaint ids each
}

export interface ComplaintSummary {
  id: string; // "CMP-48213"
  receivedAt: string;
  category: 'wall_panel_leak';
  textRedacted: string;
  grade: Grade;
  homeId: string | null;
  crewId: string | null;
  crewName: string | null;
  region: string | null;
  revision: Revision | null; // set for verified/modified/inferred, null for unknown
}

export interface ComplaintPage {
  items: ComplaintSummary[];
  total: number;
  offset: number;
  limit: number;
}

export type LinkStep =
  | 'complaint_to_home'
  | 'home_to_installed_panel'
  | 'panel_to_build_record'
  | 'build_to_plm_revision'
  | 'release_to_drawing'
  | 'field_changes_after_install';

// A source record in an evidence chain, with one sentence on what it proves (and what it doesn't).
export interface ProvenRecord extends SourceRecord {
  proves: string;
}

export interface EvidenceLink {
  step: LinkStep;
  label: string;
  status: 'linked' | 'inferred' | 'missing' | 'conflicting' | 'changed' | 'none_found';
  method: string;
  note: string;
  // Who should check a missing or conflicting link (a role, not a person). null when nothing to check.
  owner: string | null;
  records: ProvenRecord[];
}

// The design trace in one line: complaint -> Procore install -> NetSuite build -> Arena release
// (parts list, change order) -> SolidWorks PDM drawing. Computed by the server.
//  verified:        every link agrees, including the drawing.
//  drawing_missing: the revision is verified from NetSuite to Arena; only the drawing link is
//                   missing. Tracked as its own gap; the complaint still counts as verified.
//  conflict:        two sources disagree on the revision, so it can't be verified.
//  incomplete:      an earlier link is missing or inferred, so the trace stops before Arena.
//  modified:        verified to a revision, but a field change after install altered the panel.
export type TraceStatus = 'verified' | 'drawing_missing' | 'conflict' | 'incomplete' | 'modified';

export interface EvidenceChain {
  complaint: ComplaintSummary & { customer: '[restricted]' };
  grade: Grade;
  gradeReason: string;
  trace: { status: TraceStatus; summary: string; owner: string | null };
  links: EvidenceLink[]; // always 6, in LinkStep order above
}

export interface ChangeRequestPayload {
  requestType: 'engineering_change_request';
  status: 'draft';
  title: string;
  affectedItem: string; // "WP-210"
  currentRevision: Revision;
  summary: string;
  evidence: {
    headline: string;
    checks: { id: CheckId; status: 'pass' | 'fail' }[];
    citations: Citation[];
  };
  requestedBy: string; // the PM
  draftedBy: string; // the agent
}

export interface ChangeRequestPreview {
  previewId: string;
  scenarioId: ScenarioId;
  createdBy: string; // only this user can confirm it
  evidenceVersion: string; // must still match at confirm time
  expiresAt: string;
  willCreateIn: 'PLM';
  note: string;
  payload: ChangeRequestPayload;
}

// Everything the demo "creates" lives only in the local server's memory.
export interface LocalRecordInfo {
  recordScope: 'local_demo';
  recordNote: string; // e.g. "Local demo record. Nothing was sent to the PLM."
  previewId: string; // the preview it was confirmed from (one record per preview)
  evidenceVersion: string;
}

export interface ChangeRequestDraft extends LocalRecordInfo {
  id: string; // "ECR-DRAFT-0001"
  status: 'draft_awaiting_engineering_triage';
  plmUrl: string;
  createdAt: string;
  createdBy: string;
  draftedBy: string;
  payload: ChangeRequestPayload;
  nextSteps: string[];
}

export interface FieldOpsPayload {
  requestType: 'field_ops_installation_check';
  title: string;
  crewId: string;
  crewName: string;
  region: string;
  homesInScope: number;
  leakHomes: number;
  reason: string;
  evidence: { headline: string; failedChecks: CheckId[]; citations: Citation[] };
  requestedBy: string;
}

export interface FieldOpsPreview {
  previewId: string;
  scenarioId: ScenarioId;
  createdBy: string;
  evidenceVersion: string;
  expiresAt: string;
  willCreateIn: 'Field operations queue';
  note: string;
  payload: FieldOpsPayload;
}

export interface FieldOpsRequest extends LocalRecordInfo {
  id: string; // "FOC-0001"
  status: 'open';
  createdAt: string;
  createdBy: string;
  payload: FieldOpsPayload;
}

// Confirm rules (server-enforced, in this order):
// 404 unknown preview -> 403 not_preview_owner -> 409 scenario_mismatch ->
// already confirmed: 200 with the SAME record and header Idempotent-Replay: true ->
// 410 preview_expired -> 409 evidence_changed -> 409 not_eligible -> 201 created.
export interface ConfirmBody {
  previewId: string;
  scenarioId: ScenarioId; // must be the preview's scenario
  confirm: true;
}

export interface AuditEntry {
  id: string;
  at: string;
  user: string;
  agent: string | null;
  mode: SessionMode;
  action: string; // e.g. "read_investigation", "create_change_request_preview", "confirm_change_request"
  target: string;
  decision: 'allowed' | 'denied';
  detail: string;
}

export interface AuditLog {
  entries: AuditEntry[]; // newest first
}

// ---- Ask the investigation (live model, read-only tools) ----
// POST /api/scenarios/:id/ask  body AskRequest -> AskAnswer
// GET  /api/ask/status          -> AskStatus
// The model picks which read-only tools to call. The server runs every tool,
// scoped to the URL's scenario and the (simulated) user, and returns only
// redacted serving-layer data. Rates, checks and available actions are always
// computed by the server, never by the model.

export type AskToolName = 'get_decision_checks' | 'get_crew_breakdown' | 'search_complaints' | 'get_complaint_evidence';

export interface DemoIdentity {
  user: string;
  role: 'pm';
  simulated: true; // no real sign-in in this demo
  label: string; // e.g. "Simulated demo identity: pm.alex (PM). No real sign-in."
}

export interface AskStatus {
  available: boolean;
  model: string | null; // e.g. "claude-opus-5-5", or "scripted-test-model" in tests
  live: boolean; // false for the scripted test model
  reason: string | null; // why it's unavailable
  identity: DemoIdentity;
}

export interface AskTurn {
  question: string; // an earlier question in this scenario's conversation (1..500 chars)
  answer: string; // the server's renderedAnswer for it (citation markers removed), <= 4000 chars
}

export interface AskRequest {
  question: string; // 1..500 chars
  // Earlier turns of this scenario's conversation, oldest first, at most 6. Context only:
  // citations in the new answer must come from records the tools return in THIS request.
  history?: AskTurn[];
}

export interface AskToolCall {
  name: AskToolName;
  input: Record<string, unknown>;
  status: 'ok' | 'error';
  summary: string; // one line: what came back
  recordKeys: string[]; // citable keys this call returned
}

export type AskCitationTarget =
  | { type: 'complaint'; id: string }
  | { type: 'check'; id: CheckId }
  | { type: 'crew'; id: string }
  | { type: 'source'; id: SourceSystem } // freshness of one source system
  | { type: 'decision'; id: 'outcome' } // the server's outcome and allowed next action
  | { type: 'headline'; id: 'rates' }; // headline leak rates per verified home

// The exact record a citation points at, as the tool returned it during this answer.
export interface AskCitedRecord {
  title: string; // e.g. "Check: Crews with both revisions", "Complaint CMP-48213"
  source: string; // e.g. "Server decision checks", "Complaints system"
  recordId: string;
  version: string | null; // source record version, or the evidence version for computed records
  timestamp: string | null; // fetched-at / received-at / computed-at, when available
  url: string | null; // synthetic source link, when the record has one
  fields: { name: string; value: string }[];
}

// Server-built evidence the app renders inside the answer, so the model never retypes
// counts. A comparison carries both sides with numerators, denominators and rates; a
// figure carries one value with its denominator and limit. Both list their sources.
export interface AskRateRow {
  label: string; // "Rev C", "Rev B"
  numerator: number; // homes with a leak
  denominator: number; // verified homes
  rate: string; // "23%"
}
export type AskDisplay =
  | { kind: 'comparison'; title: string; rows: AskRateRow[]; gapPoints: number | null; requiredGapPoints: number | null; note: string; sources: string[] }
  | { kind: 'figure'; title: string; numerator: number; denominator: number; value: string; unit: string; limit: string | null; note: string; sources: string[] };

export interface AskCitation {
  marker: string; // exactly what's inside [[...]] in the answer, e.g. "crew:crew-3|revC"
  key: string; // e.g. "complaint:CMP-48213", "check:overlap", "crew:crew-3"
  label: string;
  target: AskCitationTarget;
  record: AskCitedRecord;
  // The field the answer relied on: the model writes [[key|field]]; the server checks the
  // field exists on that record and copies its value here as the supporting excerpt.
  support: { field: string | null; excerpt: string | null; status: 'matched' | 'field_not_found' | 'no_field_named' };
  display?: AskDisplay; // set for comparison:* and figure:* records
}

export interface AskSupport {
  status: 'supported' | 'partially_supported' | 'unsupported';
  missing: string[]; // what the answer lacks, computed by the server
}

export interface AskConversationReply {
  kind: 'greeting' | 'clarification' | 'boundary';
  renderedAnswer: string;
}

export type AskReply = AskAnswer | AskConversationReply;

export interface AskAnswer {
  question: string;
  followUp: boolean; // true when earlier turns were sent as history
  // Server-computed problems serious enough to change the answer (a source whose latest sync
  // failed, or verified coverage below the checkpoint). The app shows them inside the reply.
  caveats: string[];
  // Sentences the server removed because a number in them isn't in a server record cited in
  // that sentence. Shown under View evidence; never shown as part of the reply.
  omitted: { sentence: string; numbers: string[] }[];
  scenarioId: ScenarioId;
  answer: string; // may contain [[key]] citation markers
  // What the PM reads as plain text: comparison/figure markers replaced by the server's own
  // statement (counts, denominators, rates), other citation markers removed.
  renderedAnswer: string;
  citations: AskCitation[]; // only keys that resolved to records returned in this request
  citationCheck: { status: 'passed' | 'failed'; checked: number; unresolved: string[] };
  toolCalls: AskToolCall[];
  support: AskSupport;
  evidenceVersion: string;
  evidenceGaps: string[]; // computed by the server from the tool results, not by the model
  serverDecision: {
    outcome: Outcome;
    nextStep: NextStep;
    availableAction: 'draft_change_request' | 'field_ops_check';
    note: string; // follow-ups go through the existing preview-and-confirm flow
  };
  model: string;
  live: boolean;
  stopReason: string;
  identity: DemoIdentity;
  // Measured per answer: wall-clock latency, tokens and cost summed over every model call.
  // costUsd comes from the provider's usage accounting (OpenRouter); null when not reported.
  usage: { modelCalls: number; inputTokens: number; outputTokens: number; costUsd: number | null; latencyMs: number };
}

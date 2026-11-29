// Write paths (§7). Separate sessions from the read-only investigation. The agent
// drafts; the PM previews and confirms; the only thing ever created is a *draft*
// ECR awaiting engineering triage, or an open field-ops check request.

import type {
  ChangeRequestDraft,
  ChangeRequestPreview,
  FieldOpsPreview,
  FieldOpsRequest,
  Investigation,
  ScenarioId,
} from './types';
import { AGENT_ID, FIXED_NOW, PANEL_ITEM, PREVIEW_TTL_MINUTES, addMinutes } from './config';
import { getRealNow, nextCounter, state, type PreviewRecord } from './state';

export const CHANGE_REQUEST_NEXT_STEPS = [
  'Engineering triage: the design engineering owner accepts or rejects this draft ECR.',
  'Impact analysis: cost and supplier impact (NetSuite), panels in WIP and homes in flight, code and certification impact, and effect on assembly in the field (Procore).',
  'Approval by named approvers in the PLM workflow: design engineering, manufacturing engineering and quality, plus procurement above a cost threshold. The requester cannot be an approver.',
  'Release in the PLM with an effectivity (date or serial range). The agent never approves or releases.',
  'Still to verify: whether a PLM to NetSuite release connection exists (automated integration, manual re-entry, or none).',
];

const pct = (x: number | null) => `${Math.round((x ?? 0) * 100)}%`;

export class ActionError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

function headlineText(inv: Investigation): string {
  const { revC, revB } = inv.headline;
  return `${revC.leakHomes} of ${revC.verifiedHomes} verified rev C homes (${pct(revC.rate)}) had a leak complaint, against ${revB.leakHomes} of ${revB.verifiedHomes} verified rev B homes (${pct(revB.rate)}).`;
}

function nextPreviewId(): string {
  return `PRV-${String(nextCounter('preview')).padStart(4, '0')}`;
}

export function changeRequestEligible(inv: Investigation): boolean {
  return inv.decision.outcome === 'engineering_review_candidate' && inv.decision.candidateRevision === 'C';
}

export function fieldOpsEligible(inv: Investigation): boolean {
  return inv.decision.nextStep === 'field_ops_check' && inv.decision.fieldOpsTarget !== null;
}

export function createChangeRequestPreview(inv: Investigation, user: string): ChangeRequestPreview {
  if (!changeRequestEligible(inv)) {
    throw new ActionError(
      409,
      'not_eligible',
      `The investigation is ${inv.decision.outcome}; a change request can be drafted only for an engineering review candidate. Failed checks: ${inv.decision.failedChecks.join(', ')}.`,
    );
  }
  const preview: ChangeRequestPreview = {
    previewId: nextPreviewId(),
    scenarioId: inv.scenarioId,
    createdBy: user,
    evidenceVersion: inv.evidenceVersion,
    expiresAt: addMinutes(FIXED_NOW, PREVIEW_TTL_MINUTES),
    willCreateIn: 'PLM',
    note: 'Confirming creates one draft engineering change request and nothing else. It is not approved or released: engineering triages it, and named approvers sign off in the PLM workflow. In this demo the draft is a local demo record; nothing is sent to a real PLM.',
    payload: {
      requestType: 'engineering_change_request',
      status: 'draft',
      title: `Engineering review: ${PANEL_ITEM} rev C wall-panel leak rate`,
      affectedItem: PANEL_ITEM,
      currentRevision: 'C',
      summary: `Verified evidence associates ${PANEL_ITEM} rev C with more wall-panel leak complaints than rev B (${pct(inv.headline.revC.rate)} vs ${pct(inv.headline.revB.rate)} of verified homes), and the gap holds within every comparable crew. This is an association, not a proven cause: engineering should also check what else changed with rev C, such as supplier batches or factory process. ${inv.coverage.totalComplaints - inv.coverage.byGrade.verified} complaints are not verified and were not counted.`,
      evidence: {
        headline: headlineText(inv),
        checks: inv.checks.map((c) => ({ id: c.id, status: c.status })),
        citations: inv.narrative.citations,
      },
      requestedBy: user,
      draftedBy: AGENT_ID,
    },
  };
  state.previews.set(preview.previewId, { kind: 'change_request', preview, createdAtRealMs: getRealNow(), used: false, user });
  return preview;
}

export function createFieldOpsPreview(inv: Investigation, user: string): FieldOpsPreview {
  if (!fieldOpsEligible(inv)) {
    throw new ActionError(
      409,
      'not_eligible',
      `The investigation's next step is ${inv.decision.nextStep}; a field-operations check is offered only when the comparison is inconclusive.`,
    );
  }
  const t = inv.decision.fieldOpsTarget!;
  const crew = inv.crews.find((c) => c.crewId === t.crewId)!;
  const preview: FieldOpsPreview = {
    previewId: nextPreviewId(),
    scenarioId: inv.scenarioId,
    createdBy: user,
    evidenceVersion: inv.evidenceVersion,
    expiresAt: addMinutes(FIXED_NOW, PREVIEW_TTL_MINUTES),
    willCreateIn: 'Field operations queue',
    note: 'Confirming opens one installation check request for field operations. It is a request to check installation and local conditions, not a finding about a crew. In this demo the request is a local demo record; nothing is sent to a real queue.',
    payload: {
      requestType: 'field_ops_installation_check',
      title: `Field operations check: wall-panel installation on ${t.crewName} (${t.region}) homes`,
      crewId: t.crewId,
      crewName: t.crewName,
      region: t.region,
      homesInScope: t.verifiedHomes,
      leakHomes: t.leakHomes,
      reason: `The rev C vs rev B comparison is inconclusive. Blocked by: ${inv.decision.blockingChecks.map((id) => inv.checks.find((c) => c.id === id)!.label.toLowerCase()).join('; ')}. Within ${t.crewName}, the only crew with enough verified homes on both revisions, leak rates are similar (${pct(crew.revC.rate)} vs ${pct(crew.revB.rate)}). That rests on one crew, so it is context rather than proof, but it suggests the overall gap may reflect installation or local conditions in the ${t.region} region rather than the design. Recording panel serials on other crews' jobs would make a fair comparison possible.`,
      evidence: { headline: headlineText(inv), failedChecks: inv.decision.failedChecks, citations: inv.narrative.citations },
      requestedBy: user,
    },
  };
  state.previews.set(preview.previewId, { kind: 'field_ops', preview, createdAtRealMs: getRealNow(), used: false, user });
  return preview;
}

export interface ConfirmRequest {
  previewId: string;
  scenarioId: ScenarioId;
  user: string;
}

export type TakeResult =
  | { replay: false; rec: PreviewRecord }
  | { replay: true; rec: PreviewRecord; recordId: string };

/**
 * Shared confirm rules, in order:
 * 1. unknown preview (or other kind) -> 404
 * 2. a different user than the one who made the preview -> 403 (checked before
 *    anything is revealed, so a replay can't leak the record to someone else)
 * 3. a different scenario than the preview's -> 409 scenario_mismatch
 * 4. already confirmed -> replay: the caller returns the SAME record (retry / double-click)
 * 5. expired -> 410, review a fresh preview
 * 6. evidence changed since the preview -> 409 evidence_changed, review a fresh preview
 * 7. no longer eligible -> 409 not_eligible
 * Node runs this synchronously, so two simultaneous confirms can't both pass step 4.
 */
export function takePreview(
  kind: PreviewRecord['kind'],
  req: ConfirmRequest,
  current: (scenarioId: ScenarioId) => { evidenceVersion: string; eligible: boolean },
): TakeResult {
  const rec = state.previews.get(req.previewId);
  if (!rec || rec.kind !== kind) throw new ActionError(404, 'preview_not_found', `No ${kind.replace('_', '-')} preview with id ${req.previewId}.`);
  if (rec.user !== req.user) {
    throw new ActionError(403, 'not_preview_owner', `Only ${rec.user}, who created preview ${req.previewId}, can confirm it. Nothing was written.`);
  }
  if (rec.preview.scenarioId !== req.scenarioId) {
    throw new ActionError(
      409,
      'scenario_mismatch',
      `Preview ${req.previewId} is for ${rec.preview.scenarioId}, not ${req.scenarioId}. Review a fresh preview for this scenario. Nothing was written.`,
    );
  }
  if (rec.used && rec.createdRecordId) return { replay: true, rec, recordId: rec.createdRecordId };
  if (getRealNow() - rec.createdAtRealMs > PREVIEW_TTL_MINUTES * 60_000) {
    throw new ActionError(410, 'preview_expired', `Preview ${req.previewId} expired after ${PREVIEW_TTL_MINUTES} minutes. Review a fresh preview before confirming. Nothing was written.`);
  }
  const now = current(rec.preview.scenarioId);
  if (now.evidenceVersion !== rec.preview.evidenceVersion) {
    throw new ActionError(
      409,
      'evidence_changed',
      `The evidence changed after this preview was made (${rec.preview.evidenceVersion} -> ${now.evidenceVersion}). Review a fresh preview before confirming. Nothing was written.`,
    );
  }
  if (!now.eligible) throw new ActionError(409, 'not_eligible', 'Eligibility re-check failed; nothing was written.');
  rec.used = true;
  return { replay: false, rec };
}

export function confirmChangeRequest(rec: PreviewRecord, user: string): ChangeRequestDraft {
  if (rec.kind !== 'change_request') throw new Error('wrong preview kind');
  const id = `ECR-DRAFT-${String(nextCounter('ecr')).padStart(4, '0')}`;
  const draft: ChangeRequestDraft = {
    id,
    status: 'draft_awaiting_engineering_triage',
    plmUrl: `https://plm.example.test/ecr/${id}`,
    createdAt: FIXED_NOW,
    createdBy: user,
    draftedBy: AGENT_ID,
    payload: rec.preview.payload,
    nextSteps: CHANGE_REQUEST_NEXT_STEPS.slice(),
    recordScope: 'local_demo',
    recordNote: "Local demo record, held in this server's memory. Nothing was sent to the PLM; the link is synthetic.",
    previewId: rec.preview.previewId,
    evidenceVersion: rec.preview.evidenceVersion,
  };
  state.changeRequests.push(draft);
  rec.createdRecordId = id;
  return draft;
}

export function confirmFieldOps(rec: PreviewRecord, user: string): FieldOpsRequest {
  if (rec.kind !== 'field_ops') throw new Error('wrong preview kind');
  const req: FieldOpsRequest = {
    id: `FOC-${String(nextCounter('foc')).padStart(4, '0')}`,
    status: 'open',
    createdAt: FIXED_NOW,
    createdBy: user,
    payload: rec.preview.payload,
    recordScope: 'local_demo',
    recordNote: "Local demo record, held in this server's memory. Nothing was sent to a field operations queue.",
    previewId: rec.preview.previewId,
    evidenceVersion: rec.preview.evidenceVersion,
  };
  state.fieldOpsRequests.push(req);
  rec.createdRecordId = req.id;
  return req;
}

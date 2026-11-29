import { useEffect, useRef, useState } from 'react';
import { ApiRequestError, errorMessage, getApi } from '../api/client';
import type {
  ChangeRequestDraft,
  ChangeRequestPreview,
  Citation,
  FieldOpsPreview,
  FieldOpsRequest,
  Investigation,
  SessionMode,
} from '../api/types';
import { CHECK_NAME, MODE_LABEL, time } from '../format';
import Modal from './Modal';

type Preview = { kind: 'cr'; p: ChangeRequestPreview } | { kind: 'fo'; p: FieldOpsPreview };
type Success = { kind: 'cr'; d: ChangeRequestDraft } | { kind: 'fo'; d: FieldOpsRequest };

export default function NextStepPanel({
  investigation: inv,
  onSessionChange,
  startRequest,
}: {
  investigation: Investigation;
  onSessionChange?: (mode: SessionMode | null) => void;
  // Set by "Ask the investigation": opens the same leave-read-only -> preview -> confirm flow.
  startRequest?: { kind: 'cr' | 'fo'; nonce: number } | null;
}) {
  // 'leaving' = the PM is asked to leave the read-only investigation before any preview exists.
  const [leaving, setLeaving] = useState<'cr' | 'fo' | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [success, setSuccess] = useState<Success | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const d = inv.decision;
  const isCandidate = d.outcome === 'engineering_review_candidate' && d.nextStep === 'draft_change_request';

  const handledNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!startRequest || handledNonce.current === startRequest.nonce) return;
    handledNonce.current = startRequest.nonce;
    // Only the action the server allows; the server re-checks eligibility on preview and confirm anyway.
    const allowed = inv.decision.nextStep === 'draft_change_request' ? 'cr' : 'fo';
    if (startRequest.kind === allowed) askToLeave(allowed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startRequest]);

  function askToLeave(kind: 'cr' | 'fo') {
    setError(null);
    setSuccess(null);
    setLeaving(kind);
  }

  function endSession() {
    onSessionChange?.(null);
  }

  async function prepare(kind: 'cr' | 'fo') {
    setBusy(true);
    setError(null);
    setLeaving(null);
    onSessionChange?.(kind === 'cr' ? 'change_request_session' : 'field_ops_request_session');
    try {
      const api = await getApi();
      if (kind === 'cr') setPreview({ kind, p: await api.createChangeRequestPreview(inv.scenarioId) });
      else setPreview({ kind, p: await api.createFieldOpsPreview(inv.scenarioId) });
    } catch (e) {
      setError(errorMessage(e));
      endSession();
    } finally {
      setBusy(false);
    }
  }

  // Guards a fast double-click before the disabled state renders; the server is idempotent too.
  const confirming = useRef(false);
  // Set when the server says this preview can't be used any more and a fresh one is needed.
  const [needsFresh, setNeedsFresh] = useState(false);

  async function confirm() {
    if (!preview || confirming.current) return;
    confirming.current = true;
    setBusy(true);
    setError(null);
    setNeedsFresh(false);
    try {
      const api = await getApi();
      const body = { previewId: preview.p.previewId, scenarioId: inv.scenarioId, confirm: true as const };
      if (preview.kind === 'cr') setSuccess({ kind: 'cr', d: await api.confirmChangeRequest(body) });
      else setSuccess({ kind: 'fo', d: await api.confirmFieldOps(body) });
      setPreview(null);
      endSession();
    } catch (e) {
      setError(errorMessage(e));
      if (e instanceof ApiRequestError && ['preview_expired', 'evidence_changed', 'scenario_mismatch'].includes(e.code)) setNeedsFresh(true);
    } finally {
      confirming.current = false;
      setBusy(false);
    }
  }

  async function reviewFresh() {
    if (!preview) return;
    const kind = preview.kind;
    setNeedsFresh(false);
    setPreview(null);
    await prepare(kind); // a new preview on the current evidence; still nothing is written
  }

  function cancel() {
    setPreview(null);
    setLeaving(null);
    setError(null);
    endSession();
  }

  return (
    <section className="card next-step" data-testid="next-step" data-next-step={d.nextStep}>
      <div className="card-head">
        <h2>What to do next</h2>
      </div>

      {isCandidate ? (
        <div className="next-body">
          <p className="summary-lead">
            Send rev {d.candidateRevision} to engineering as a <strong>draft change request</strong>.
          </p>
          <p className="small muted">You'll see exactly what will be saved before you confirm. Engineering decides; nothing is approved or released here.</p>
          <button className="btn btn-primary" data-testid="prepare-change-request" disabled={busy} onClick={() => askToLeave('cr')}>
            {busy && !preview ? 'Preparing…' : 'Prepare draft change request'}
          </button>
        </div>
      ) : (
        <div className="next-body">
          <p className="summary-lead">
            Ask field operations to <strong>check wall-panel installation</strong>
            {d.fieldOpsTarget ? <> on {d.fieldOpsTarget.crewName} ({d.fieldOpsTarget.region}) homes</> : null}.
          </p>
          {d.fieldOpsTarget && (
            <p className="small" data-testid="field-ops-target">
              {d.fieldOpsTarget.verifiedHomes} homes in scope, {d.fieldOpsTarget.leakHomes} with a leak complaint · WP-210 wet-area wall panel
            </p>
          )}
          <p className="small muted">This is a check, not a judgment of the crew.</p>
          <div className="actions">
            <button className="btn btn-primary" data-testid="prepare-field-ops" disabled={busy} onClick={() => askToLeave('fo')}>
              {busy && !preview ? 'Preparing…' : 'Prepare field-ops check'}
            </button>
          </div>
          <p className="unavailable" data-testid="change-request-unavailable">
            <span className="k">Draft change request</span> Not available yet: it needs a fair comparison, with the coverage checkpoint and all four checks passing.
          </p>
        </div>
      )}

      <p className="action-note">You'll review a preview first. Nothing is saved until you confirm.</p>

      {error && !preview && (
        <p className="error-text" role="alert" data-testid="action-error">{error}</p>
      )}

      {success && <SuccessPanel s={success} onDismiss={() => setSuccess(null)} />}

      {leaving && (
        <Modal
          title="Leave the read-only investigation?"
          onClose={cancel}
          footer={
            <>
              <button className="btn btn-ghost" data-testid="stay-read-only" onClick={cancel}>
                Stay in read-only investigation
              </button>
              <button className="btn btn-primary" data-testid="start-session" onClick={() => prepare(leaving)}>
                {leaving === 'cr' ? 'Leave read-only and start change-request session' : 'Leave read-only and start field-ops request session'}
              </button>
            </>
          }
        >
          <div data-testid="leave-read-only-dialog">
            <p>
              The investigation so far has been <strong>read-only</strong>: the agent had no tool that can write anything.
            </p>
            <p>
              {leaving === 'cr'
                ? 'Starting a change-request session gives the agent one draft-only tool. It prepares a preview of a draft engineering change request; nothing is created until you confirm that exact preview, and the agent can never approve or release it.'
                : 'Starting a field-ops request session lets the agent prepare a preview of one installation-check request; nothing is created until you confirm that exact preview.'}
            </p>
            <p className="muted small">In this demo, anything you confirm is saved only as a local demo record on this machine.</p>
          </div>
        </Modal>
      )}

      {preview && (
        <Modal
          title={preview.kind === 'cr' ? 'Preview: draft engineering change request' : 'Preview: field-ops installation check'}
          onClose={cancel}
          footer={
            <>
              <button className="btn btn-ghost" data-testid="cancel-action" onClick={cancel} disabled={busy}>
                Cancel (creates nothing)
              </button>
              <button className="btn btn-primary" data-testid="confirm-action" onClick={confirm} disabled={busy}>
                {busy ? 'Creating…' : preview.kind === 'cr' ? 'Confirm and create draft' : 'Confirm and create request'}
              </button>
            </>
          }
        >
          <div className="session-switch" data-testid="active-session">
            <span className="pill">{MODE_LABEL[preview.kind === 'cr' ? 'change_request_session' : 'field_ops_request_session']}</span>
            <span className="muted small" data-testid="preview-meta">
              Preview {preview.p.previewId} · created by {preview.p.createdBy} (simulated identity) · evidence {preview.p.evidenceVersion} · expires {time(preview.p.expiresAt)}
            </span>
          </div>
          {preview.kind === 'cr' ? <CrPreviewBody p={preview.p} /> : <FoPreviewBody p={preview.p} />}
          {error && <p className="error-text" role="alert" data-testid="action-error">{error}</p>}
          {needsFresh && (
            <button className="btn" data-testid="refresh-preview" onClick={() => void reviewFresh()} disabled={busy}>
              Review a fresh preview
            </button>
          )}
        </Modal>
      )}
    </section>
  );
}

function CrPreviewBody({ p }: { p: ChangeRequestPreview }) {
  const pl = p.payload;
  return (
    <div data-testid="preview-payload">
      <p className="notice">
        Will create in <strong data-testid="will-create-in">{p.willCreateIn}</strong> as a <strong>draft</strong>. {p.note}
        {!/approve/i.test(p.note) && ' The agent cannot approve or release this change.'}
      </p>
      <dl className="kv">
        <dt>Title</dt><dd>{pl.title}</dd>
        <dt>Item</dt><dd className="mono">{pl.affectedItem}</dd>
        <dt>Revision</dt><dd className="mono">{pl.currentRevision}</dd>
        <dt>Type / status</dt><dd>{pl.requestType} · {pl.status}</dd>
        <dt>Summary</dt><dd>{pl.summary}</dd>
        <dt>Headline</dt><dd>{pl.evidence.headline}</dd>
        <dt>Checks</dt>
        <dd>
          {pl.evidence.checks.map((c) => (
            <span key={c.id} className={`status-chip ${c.status}`}>{CHECK_NAME[c.id]}: {c.status}</span>
          ))}
        </dd>
        <dt>Citations</dt><dd><CitationMini list={pl.evidence.citations} /></dd>
        <dt>Requested by</dt><dd>{pl.requestedBy}</dd>
        <dt>Drafted by</dt><dd>{pl.draftedBy}</dd>
      </dl>
      <details>
        <summary>Exact payload (JSON)</summary>
        <pre className="json">{JSON.stringify(pl, null, 2)}</pre>
      </details>
    </div>
  );
}

function FoPreviewBody({ p }: { p: FieldOpsPreview }) {
  const pl = p.payload;
  return (
    <div data-testid="preview-payload">
      <p className="notice">
        Will create in <strong data-testid="will-create-in">{p.willCreateIn}</strong>. {p.note}
      </p>
      <dl className="kv">
        <dt>Title</dt><dd>{pl.title}</dd>
        <dt>Crew / region</dt><dd>{pl.crewName} ({pl.region})</dd>
        <dt>Homes in scope</dt><dd>{pl.homesInScope} ({pl.leakHomes} with a leak complaint)</dd>
        <dt>Reason</dt><dd>{pl.reason}</dd>
        <dt>Headline</dt><dd>{pl.evidence.headline}</dd>
        <dt>Failed checks</dt><dd>{pl.evidence.failedChecks.map((c) => CHECK_NAME[c]).join(', ')}</dd>
        <dt>Citations</dt><dd><CitationMini list={pl.evidence.citations} /></dd>
        <dt>Requested by</dt><dd>{pl.requestedBy}</dd>
      </dl>
      <details>
        <summary>Exact payload (JSON)</summary>
        <pre className="json">{JSON.stringify(pl, null, 2)}</pre>
      </details>
    </div>
  );
}

function CitationMini({ list }: { list: Citation[] }) {
  return (
    <ul className="cite-mini">
      {list.map((c) => (
        <li key={c.id}>
          <span className="mono">[{c.id}]</span> {c.label} —{' '}
          <a href={c.source.url} target="_blank" rel="noreferrer" className="mono small">
            {c.source.sourceSystem}/{c.source.sourceId}@{c.source.version}
          </a>
        </li>
      ))}
    </ul>
  );
}

function SuccessPanel({ s, onDismiss }: { s: Success; onDismiss: () => void }) {
  return (
    <div className="success" data-testid="action-success" role="status">
      <div className="success-head">
        <strong>
          <span className="pill pill-local" data-testid="local-demo-record">Local demo record</span>{' '}
          {s.kind === 'cr' ? 'Draft change request saved' : 'Field-ops check request saved'}:{' '}
          <span className="mono" data-testid="created-id">{s.d.id}</span>
        </strong>
        <button className="link" onClick={onDismiss}>Dismiss</button>
      </div>
      <p className="small" data-testid="record-note">{s.d.recordNote} You're back in the read-only investigation.</p>
      <p>
        Status: <span className="mono" data-testid="created-status">{s.d.status}</span> · created {time(s.d.createdAt)} by{' '}
        {s.d.createdBy}
        {s.kind === 'cr' && <> · drafted by {s.d.draftedBy}</>}
      </p>
      {s.kind === 'cr' ? (
        <>
          <p>
            Synthetic PLM link: <a href={s.d.plmUrl} target="_blank" rel="noreferrer" className="mono">{s.d.plmUrl}</a>{' '}
            <span className="muted small">(nothing was sent to a PLM)</span>
          </p>
          <span className="k">What happens next (outside the agent)</span>
          <ol data-testid="next-steps">
            {s.d.nextSteps.map((n, i) => <li key={i}>{n}</li>)}
          </ol>
        </>
      ) : (
        <p>
          In a live system, field operations would check wall-panel installation and local conditions for {s.d.payload.crewName} (
          {s.d.payload.region}) homes and record findings in Procore against the panel serial. Nothing was sent to a field
          operations queue.
        </p>
      )}
    </div>
  );
}

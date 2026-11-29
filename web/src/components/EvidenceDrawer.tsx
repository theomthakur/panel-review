import { getApi } from '../api/client';
import type { ScenarioId } from '../api/types';
import { time } from '../format';
import { useAsync } from '../useAsync';
import Modal from './Modal';
import TraceChain, { TraceResult } from './TraceChain';

export default function EvidenceDrawer({ scenarioId, complaintId, onClose }: { scenarioId: ScenarioId; complaintId: string; onClose: () => void }) {
  const ev = useAsync(() => getApi().then((a) => a.getEvidence(scenarioId, complaintId)), [scenarioId, complaintId]);
  const e = ev.data;
  return (
    <Modal title={`Evidence chain · ${complaintId}`} onClose={onClose} variant="drawer" testId="evidence-drawer">
      {ev.error && <p className="error-text" role="alert">{ev.error}</p>}
      {!e && !ev.error && <p className="muted">Loading evidence…</p>}
      {e && (
        <div className="stack-sm">
          <div className="evidence-head">
            <span className={`grade grade-${e.grade} lg`} data-testid="evidence-grade">{e.grade}</span>
            <p data-testid="grade-reason">{e.gradeReason}</p>
          </div>
          <dl className="kv">
            <dt>Customer</dt><dd data-testid="evidence-customer"><span className="restricted">{e.complaint.customer}</span></dd>
            <dt>Received</dt><dd>{time(e.complaint.receivedAt)}</dd>
            <dt>Home</dt><dd className="mono">{e.complaint.homeId ?? '—'}</dd>
            <dt>Crew</dt><dd>{e.complaint.crewName ? `${e.complaint.crewName} (${e.complaint.region})` : '—'}</dd>
            <dt>Revision</dt><dd className="mono">{e.complaint.revision ?? 'unknown'}</dd>
            <dt>Text</dt><dd className="untrusted"><span className="k">Untrusted customer content (redacted)</span>{e.complaint.textRedacted}</dd>
          </dl>
          <TraceResult chain={e} />
          <TraceChain chain={e} />
        </div>
      )}
    </Modal>
  );
}

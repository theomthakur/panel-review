import { getApi } from '../api/client';
import type { EvidenceLink, ScenarioId } from '../api/types';
import { time } from '../format';
import { useAsync } from '../useAsync';
import Modal from './Modal';

const STATUS_LABEL: Record<EvidenceLink['status'], string> = {
  linked: 'Linked',
  inferred: 'Inferred',
  missing: 'Missing',
  changed: 'Changed',
  none_found: 'None found',
  conflicting: 'Conflicting',
};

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
          <ol className="chain" data-testid="evidence-chain">
            {e.links.map((l, i) => (
              <li key={l.step} className={`link-step st-${l.status}`} data-testid={`link-${l.step}`} data-status={l.status}>
                <div className="link-head">
                  <span className="step-n">{i + 1}</span>
                  <strong>{l.label}</strong>
                  <span className={`link-status st-${l.status}`}>{STATUS_LABEL[l.status]}</span>
                </div>
                <div className="link-body">
                  <div className="small"><span className="k">Method</span> {l.method}</div>
                  <div className="small">{l.note}</div>
                  {l.records.length > 0 ? (
                    <ul className="records">
                      {l.records.map((r) => (
                        <li key={`${r.sourceSystem}-${r.sourceId}`}>
                          <span className="pill sm">{r.sourceSystem}</span>{' '}
                          <a href={r.url} target="_blank" rel="noreferrer" className="mono">{r.sourceId}</a>{' '}
                          <span className="muted mono small">{r.version} · fetched {time(r.fetchedAt)}</span>
                          <div className="small">{r.summary}</div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="muted small">No source record.</div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Modal>
  );
}

import { useState } from 'react';
import LoadingState from './LoadingState';
import { getApi } from '../api/client';
import { MODE_LABEL, time } from '../format';
import { useAsync } from '../useAsync';

const ACTION_LABEL: Record<string, string> = {
  read_investigation: 'Opened investigation',
  read_evidence: 'Viewed complaint evidence',
  ask_investigation: 'Asked a question',
  leave_read_only_investigation: 'Opened request session',
  create_change_request_preview: 'Previewed engineering request',
  create_field_ops_preview: 'Previewed installation check',
  confirm_change_request: 'Saved engineering draft',
  confirm_field_ops_request: 'Saved installation check',
  sync_sources: 'Refreshed source data',
  simulate_source_sync: 'Simulated a source update',
  demo_source_case: 'Changed a simulated source record',
  demo_source_outage: 'Changed a simulated outage',
  demo_source_record: 'Changed a simulated build record',
};
const REQUEST_ACTIONS = new Set(['confirm_change_request', 'confirm_field_ops_request']);
const READ_ACTIONS = new Set(['read_investigation', 'read_evidence', 'ask_investigation']);
const TARGET_LABEL: Record<string, string> = {
  'balanced-crews': 'Crews balanced',
  'one-crew-dominates': 'One crew dominates',
};

export default function ActivityView() {
  const [sort, setSort] = useState('newest');
  const [decision, setDecision] = useState('');
  const [view, setView] = useState('key');
  const data = useAsync(
    () =>
      getApi().then(async (a) => {
        const [audit, drafts, requests] = await Promise.all([a.getAudit(), a.listChangeRequests(), a.listFieldOpsRequests()]);
        return { audit, drafts, requests };
      }),
    [],
  );
  if (data.error) return <p className="error-text" role="alert">{data.error}</p>;
  if (!data.data) return <LoadingState label="Loading activity…" />;
  const { audit, drafts, requests } = data.data;
  const entries = audit.entries
    .filter((entry) => !decision || entry.decision === decision)
    .filter((entry) => view === 'all'
      || (view === 'reads' && READ_ACTIONS.has(entry.action))
      || (view === 'key' && (entry.decision === 'denied' || REQUEST_ACTIONS.has(entry.action))));
  if (sort === 'oldest') entries.reverse();
  return (
    <div className="stack" data-testid="activity">
      <div className="row-end">
        <button className="btn btn-ghost" data-testid="refresh-activity" onClick={data.reload}>Refresh</button>
      </div>
      <div className="two-col">
        <section className="card">
          <div className="card-head"><h2>Draft change requests</h2><span className="pill">{drafts.length}</span></div>
          {drafts.length === 0 ? <p className="muted small">None yet.</p> : (
            <ul className="plain" data-testid="draft-list">
              {drafts.map((d) => (
                <li key={d.id} data-testid={`draft-${d.id}`}>
                  <strong className="mono">{d.id}</strong> · {d.payload.title}
                  <div className="small muted">Awaiting engineering review · {time(d.createdAt)} · by {d.createdBy}, drafted by {d.draftedBy}</div>
                  <a className="small mono" href={d.plmUrl} target="_blank" rel="noreferrer">{d.plmUrl}</a>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card">
          <div className="card-head"><h2>Field-ops check requests</h2><span className="pill">{requests.length}</span></div>
          {requests.length === 0 ? <p className="muted small">None yet.</p> : (
            <ul className="plain" data-testid="field-ops-list">
              {requests.map((r) => (
                <li key={r.id} data-testid={`field-ops-${r.id}`}>
                  <strong className="mono">{r.id}</strong> · {r.payload.title}
                  <div className="small muted">Open · {time(r.createdAt)} · by {r.createdBy} · {r.payload.homesInScope} homes</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="card">
        <div className="card-head"><h2>Activity history</h2><span className="muted small">Demo audit trail</span></div>
        <div className="filters">
          <label>
            Show
            <select value={view} onChange={(event) => setView(event.target.value)}>
              <option value="key">Requests and blocked actions</option>
              <option value="reads">Investigation reads</option>
              <option value="all">All activity</option>
            </select>
          </label>
          <label>
            Decision
            <select value={decision} onChange={(event) => setDecision(event.target.value)}>
              <option value="">All decisions</option>
              <option value="allowed">Allowed</option>
              <option value="denied">Denied</option>
            </select>
          </label>
          <label>
            Sort by time
            <select value={sort} onChange={(event) => setSort(event.target.value)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </label>
        </div>
        <div className="table-wrap">
          <table className="table" data-testid="audit-table">
            <thead>
              <tr><th aria-sort={sort === 'newest' ? 'descending' : 'ascending'}>Time (UTC)</th><th>Action</th><th>Who</th><th>Record or scenario</th><th>Outcome</th><th>Details</th></tr>
            </thead>
            <tbody>
              {entries.length === 0 && <tr><td colSpan={6} className="muted">No matching activity. Choose All activity to see routine reads and syncs.</td></tr>}
              {entries.map((e) => (
                <tr key={e.id} data-testid={`audit-${e.id}`} data-action={e.action} data-decision={e.decision}>
                  <td className="nowrap mono small"><time dateTime={e.at}>{e.at.slice(0, 19).replace('T', ' ')}Z</time></td>
                  <td><strong>{e.decision === 'denied' && REQUEST_ACTIONS.has(e.action) ? 'Request confirmation' : ACTION_LABEL[e.action] ?? e.action.replace(/_/g, ' ')}</strong></td>
                  <td>{e.user}<div className="small muted">{e.agent ? 'Investigation agent' : MODE_LABEL[e.mode]}</div></td>
                  <td className="small">{TARGET_LABEL[e.target] ?? e.target}</td>
                  <td><span className={`status-chip ${e.decision === 'allowed' ? 'pass' : 'fail'}`}>{e.decision === 'allowed' ? 'Allowed' : 'Blocked'}</span></td>
                  <td className="small">{e.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

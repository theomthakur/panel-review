import { useState } from 'react';
import LoadingState from './LoadingState';
import { getApi } from '../api/client';
import { MODE_LABEL, time } from '../format';
import { useAsync } from '../useAsync';

export default function ActivityView() {
  const [sort, setSort] = useState('newest');
  const [decision, setDecision] = useState('');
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
  const entries = audit.entries.filter((entry) => !decision || entry.decision === decision);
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
                  <div className="small muted">{d.status} · {time(d.createdAt)} · by {d.createdBy}, drafted by {d.draftedBy}</div>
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
                  <div className="small muted">{r.status} · {time(r.createdAt)} · by {r.createdBy} · {r.payload.homesInScope} homes</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <section className="card">
        <div className="card-head"><h2>Audit log</h2></div>
        <div className="filters">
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
              <tr><th aria-sort={sort === 'newest' ? 'descending' : 'ascending'}>Time (UTC)</th><th>User</th><th>Agent</th><th>Mode</th><th>Action</th><th>Target</th><th>Decision</th><th>Detail</th></tr>
            </thead>
            <tbody>
              {entries.length === 0 && <tr><td colSpan={8} className="muted">No matching entries.</td></tr>}
              {entries.map((e) => (
                <tr key={e.id} data-testid={`audit-${e.id}`} data-action={e.action} data-decision={e.decision}>
                  <td className="nowrap mono small">{time(e.at)}</td>
                  <td>{e.user}</td>
                  <td className="small">{e.agent ?? '—'}</td>
                  <td className="small">{MODE_LABEL[e.mode] ?? e.mode}</td>
                  <td className="mono small">{e.action}</td>
                  <td className="mono small">{e.target}</td>
                  <td><span className={`status-chip ${e.decision === 'allowed' ? 'pass' : 'fail'}`}>{e.decision}</span></td>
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

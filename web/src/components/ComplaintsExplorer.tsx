import { useState } from 'react';
import { getApi } from '../api/client';
import type { Grade, Revision, ScenarioId } from '../api/types';
import { GRADES, GRADE_HELP, time } from '../format';
import { useAsync } from '../useAsync';
import EvidenceDrawer from './EvidenceDrawer';
import LoadingState from './LoadingState';

const PAGE = 25;
const CREWS = [
  { id: 'crew-1', label: 'Crew 1 (North)' },
  { id: 'crew-2', label: 'Crew 2 (Central)' },
  { id: 'crew-3', label: 'Crew 3 (South)' },
];

export default function ComplaintsExplorer({ scenarioId }: { scenarioId: ScenarioId }) {
  const [grade, setGrade] = useState<Grade | ''>('');
  const [crewId, setCrewId] = useState('');
  const [revision, setRevision] = useState<Revision | ''>('');
  const [from, setFrom] = useState('');
  const [through, setThrough] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  const page = useAsync(
    () => getApi().then((a) => a.listComplaints(scenarioId, {
      grade, crewId, revision, from: from || undefined, through: through || undefined, sort, offset, limit: PAGE,
    })),
    [scenarioId, grade, crewId, revision, from, through, sort, offset],
  );

  const setFilter = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setOffset(0);
  };
  const total = page.data?.total ?? 0;
  const filtered = Boolean(grade || crewId || revision || from || through);
  function clearFilters() {
    setGrade('');
    setCrewId('');
    setRevision('');
    setFrom('');
    setThrough('');
    setOffset(0);
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>Reported leaks</h2>
          <span className="muted small">Select a complaint to open its evidence.</span>
        </div>
        <div className="filters" data-testid="complaint-filters">
          <label>
            Grade
            <select data-testid="filter-grade" value={grade} onChange={(e) => setFilter(setGrade)(e.target.value as Grade | '')}>
              <option value="">All</option>
              {GRADES.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </label>
          <label>
            Crew
            <select data-testid="filter-crew" value={crewId} onChange={(e) => setFilter(setCrewId)(e.target.value)}>
              <option value="">All</option>
              {CREWS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <label>
            Revision
            <select data-testid="filter-revision" value={revision} onChange={(e) => setFilter(setRevision)(e.target.value as Revision | '')}>
              <option value="">All</option>
              <option value="C">C</option>
              <option value="B">B</option>
            </select>
          </label>
          <label>
            Sort by date
            <select value={sort} onChange={(e) => setFilter(setSort)(e.target.value as typeof sort)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </label>
          <details className="table-date-filter">
            <summary>{from || through ? 'Date range applied' : 'Date range'}</summary>
            <div className="table-date-fields">
              <label>From <input type="date" value={from} max={through || undefined} onChange={(e) => setFilter(setFrom)(e.target.value)} /></label>
              <label>Through <input type="date" value={through} min={from || undefined} onChange={(e) => setFilter(setThrough)(e.target.value)} /></label>
            </div>
          </details>
          {filtered && <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>Clear filters</button>}
          <span className="muted small" data-testid="complaint-total" aria-live="polite">{page.data && !page.loading && !page.error ? `${total} matching` : ''}</span>
        </div>
        {page.error && <p className="error-text" role="alert">{page.error}</p>}
        {page.loading && !page.data && <LoadingState label="Loading complaints…" />}
        <div className="table-wrap" aria-busy={page.loading}>
          <table className="table clickable" data-testid="complaint-table">
            <thead>
              <tr>
                <th>ID</th>
                <th aria-sort={sort === 'newest' ? 'descending' : 'ascending'}>Received (UTC)</th>
                <th>Grade</th>
                <th>Crew (region)</th>
                <th>Home</th>
                <th>Rev</th>
                <th>Complaint text (redacted)</th>
              </tr>
            </thead>
            <tbody className={page.loading ? 'loading' : ''}>
              {!page.error && page.data?.items.map((c) => (
                <tr
                  key={c.id}
                  data-testid={`complaint-${c.id}`}
                  tabIndex={0}
                  onClick={() => setOpenId(c.id)}
                  onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpenId(c.id)}
                >
                  <td className="mono">{c.id}</td>
                  <td className="nowrap">{time(c.receivedAt).slice(0, 10)}</td>
                  <td><span className={`grade grade-${c.grade}`} title={GRADE_HELP[c.grade]}>{c.grade}</span></td>
                  <td>{c.crewName ? `${c.crewName} (${c.region})` : '—'}</td>
                  <td className="mono">{c.homeId ?? '—'}</td>
                  <td className="mono">{c.revision ?? '—'}</td>
                  <td className="text-cell">{c.textRedacted}</td>
                </tr>
              ))}
              {!page.error && page.data && page.data.items.length === 0 && (
                <tr><td colSpan={7} className="muted">No complaints match these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <button className="btn btn-ghost" data-testid="page-prev" disabled={page.loading || Boolean(page.error) || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            Previous
          </button>
          <span className="small">
            {total === 0 ? '0' : `${offset + 1}–${Math.min(offset + PAGE, total)}`} of {total}
          </span>
          <button className="btn btn-ghost" data-testid="page-next" disabled={page.loading || Boolean(page.error) || offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
            Next
          </button>
        </div>
      </section>
      {openId && <EvidenceDrawer scenarioId={scenarioId} complaintId={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

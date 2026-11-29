import { Fragment, useState } from 'react';
import type { Citation, Narrative } from '../api/types';
import { time } from '../format';

export default function NarrativePanel({ narrative }: { narrative: Narrative }) {
  const [active, setActive] = useState<string | null>(null);
  const byId = new Map(narrative.citations.map((c) => [c.id, c]));
  const selected = active ? byId.get(active) : undefined;
  const cc = narrative.citationCheck;

  return (
    <div className="narrative" data-testid="narrative">
      <div className="narrative-meta">
        <span className="pill pill-template" data-testid="generated-by">
          Demo report · Template-generated
        </span>
        <span
          className={`pill ${cc.status === 'passed' ? 'pill-ok' : 'pill-bad'}`}
          data-testid="citation-check"
          data-status={cc.status}
        >
          Citation check {cc.status}: {cc.checked} checked
          {cc.unresolved.length > 0 && `, unresolved ${cc.unresolved.join(', ')}`}
        </span>
      </div>
      <div className="narrative-body">
        {narrative.paragraphs.map((p, i) => (
          <p key={i}>{renderWithCitations(p, byId, active, setActive)}</p>
        ))}
      </div>
      {selected && <CitationCard c={selected} onClose={() => setActive(null)} />}
      <details className="citation-list">
        <summary>All citations ({narrative.citations.length})</summary>
        <ul>
          {narrative.citations.map((c) => (
            <li key={c.id}>
              <button className="cite" onClick={() => setActive(c.id)}>{c.id}</button> {c.label} ·{' '}
              <span className="mono small">{c.source.sourceSystem} / {c.source.sourceId} / {c.source.version}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function renderWithCitations(
  text: string,
  byId: Map<string, Citation>,
  active: string | null,
  setActive: (id: string | null) => void,
) {
  const parts = text.split(/(\[c\d+\])/g);
  return parts.map((part, i) => {
    const m = /^\[(c\d+)\]$/.exec(part);
    if (!m) return <Fragment key={i}>{part}</Fragment>;
    const id = m[1];
    const known = byId.has(id);
    return (
      <button
        key={i}
        className={`cite ${active === id ? 'active' : ''} ${known ? '' : 'unresolved'}`}
        data-testid={`citation-${id}`}
        title={known ? byId.get(id)!.label : 'Unresolved citation'}
        onClick={() => setActive(active === id ? null : id)}
      >
        {id}
      </button>
    );
  });
}

function CitationCard({ c, onClose }: { c: Citation; onClose: () => void }) {
  return (
    <div className="citation-card" data-testid="citation-detail" role="region" aria-label={`Citation ${c.id}`}>
      <div className="citation-card-head">
        <strong>[{c.id}] {c.label}</strong>
        <button type="button" className="close-icon" aria-label="Close" onClick={onClose}><span aria-hidden="true">×</span></button>
      </div>
      <dl className="kv">
        <dt>Source system</dt><dd>{c.source.sourceSystem}</dd>
        <dt>Record ID</dt><dd className="mono">{c.source.sourceId}</dd>
        <dt>Version</dt><dd className="mono">{c.source.version}</dd>
        <dt>Fetched</dt><dd>{time(c.source.fetchedAt)}</dd>
        <dt>Link</dt>
        <dd>
          <a href={c.source.url} target="_blank" rel="noreferrer" className="mono">{c.source.url}</a>{' '}
          <span className="muted small">(synthetic)</span>
        </dd>
      </dl>
    </div>
  );
}

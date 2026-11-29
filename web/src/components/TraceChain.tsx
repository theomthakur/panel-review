import type { EvidenceChain, EvidenceLink, LinkStep, TraceStatus } from '../api/types';
import { SYSTEM_LABEL, time } from '../format';

export const LINK_STATUS_LABEL: Record<EvidenceLink['status'], string> = {
  linked: 'Linked',
  inferred: 'Inferred',
  missing: 'Missing',
  changed: 'Changed',
  none_found: 'None found',
  conflicting: 'Conflicting',
};

const TRACE_LABEL: Record<TraceStatus, string> = {
  verified: 'Revision verified, drawing linked',
  drawing_missing: 'Revision verified · drawing link missing',
  conflict: "Can't verify the revision",
  incomplete: 'Trace incomplete',
  modified: 'Changed in the field',
};

/** One-line result of a complaint's design trace, with who should check it. */
export function TraceResult({ chain }: { chain: EvidenceChain }) {
  const t = chain.trace;
  return (
    <div className={`trace-result tr-${t.status}`} data-testid="trace-result" data-status={t.status} role="status">
      <strong data-testid="trace-result-label">{TRACE_LABEL[t.status]}</strong>
      <span>{t.summary}</span>
      {t.owner && <span className="small" data-testid="trace-owner"><span className="k">Who should check</span> {t.owner}</span>}
    </div>
  );
}

/** The evidence chain, step by step: each record with its link and what it proves. */
export default function TraceChain({ chain, steps, testId = 'evidence-chain' }: { chain: EvidenceChain; steps?: LinkStep[]; testId?: string }) {
  const links = steps ? chain.links.filter((l) => steps.includes(l.step)) : chain.links;
  return (
    <ol className="chain" data-testid={testId}>
      {links.map((l) => (
        <li key={l.step} className={`link-step st-${l.status}`} data-testid={`link-${l.step}`} data-status={l.status}>
          <div className="link-head">
            <span className="step-n">{chain.links.indexOf(l) + 1}</span>
            <strong>{l.label}</strong>
            <span className={`link-status st-${l.status}`}>{LINK_STATUS_LABEL[l.status]}</span>
          </div>
          <div className="link-body">
            <div className="small">{l.note}</div>
            {l.owner && (l.status === 'missing' || l.status === 'conflicting') && (
              <div className="small link-owner" data-testid={`owner-${l.step}`}><span className="k">Who should check</span> {l.owner}</div>
            )}
            {l.records.length > 0 ? (
              <ul className="records">
                {l.records.map((r) => (
                  <li key={`${r.sourceSystem}-${r.sourceId}`} data-testid={`record-${r.sourceId}`}>
                    <span className="pill sm">{SYSTEM_LABEL[r.sourceSystem]}</span>{' '}
                    <a href={r.url} target="_blank" rel="noreferrer" className="mono">{r.sourceId}</a>{' '}
                    <span className="muted mono small">{r.version} · fetched {time(r.fetchedAt)}</span>
                    <div className="proves small"><span className="k">Proves</span> {r.proves}</div>
                    <div className="small muted">{r.summary}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="muted small">No source record.</div>
            )}
            <div className="muted small"><span className="k">Method</span> {l.method}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

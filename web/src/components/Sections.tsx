import { useState, type ReactNode } from 'react';
import type {
  CheckResult,
  ComplaintMixRow,
  Coverage,
  CrewRow,
  Decision,
  Investigation,
  SourceFreshness,
} from '../api/types';
import { CHECK_NAME, GRADES, GRADE_HELP, clock, formatMetric, formatThreshold, pct, points, rateText, time } from '../format';

export function Section({ title, aside, children, testId }: { title: string; aside?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="card" data-testid={testId}>
      <div className="card-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function FreshnessStrip({ sources }: { sources: SourceFreshness[] }) {
  return (
    <div className="freshness" data-testid="source-freshness">
      {sources.map((s) => (
        <div
          key={s.sourceSystem}
          className={`fresh-item ${s.stale ? 'stale' : ''}`}
          data-testid={`source-${s.sourceSystem}`}
          data-stale={s.stale}
          title={`Freshness target ${s.freshnessTargetMinutes} min`}
        >
          <span className="dot" aria-hidden />
          <span className="fresh-label">{s.label}</span>
          <span className="fresh-time">
            {s.stale ? <strong>Stale · data as of {clock(s.lastSyncedAt)}</strong> : <>synced {clock(s.lastSyncedAt)}</>}
          </span>
          {s.sync && !s.sync.ok && (
            <span className="src-error" data-testid={`source-${s.sourceSystem}-sync-error`}>
              Sync failed: {s.sync.error}. Showing the last good snapshot.
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export function CoveragePanel({ coverage }: { coverage: Coverage }) {
  const max = Math.max(...GRADES.map((g) => coverage.byGrade[g]), 1);
  return (
    <div className="coverage" data-testid="coverage">
      <div className="grade-bars">
        {GRADES.map((g) => (
          <div className="grade-row" key={g} data-testid={`coverage-${g}`} title={GRADE_HELP[g]}>
            <span className={`grade grade-${g}`}>{g}</span>
            <span className="bar-track">
              <span className={`bar bar-${g}`} style={{ width: `${(coverage.byGrade[g] / max) * 100}%` }} />
            </span>
            <span className="num">{coverage.byGrade[g]}</span>
          </div>
        ))}
        <div className="grade-row total">
          <span>Total (deduplicated)</span>
          <span />
          <span className="num">{coverage.totalComplaints}</span>
        </div>
      </div>
      <div className="checkpoint">
        <div className="meter" aria-label="Verified share against checkpoint">
          <div className="meter-fill" style={{ width: `${coverage.verifiedShare * 100}%` }} />
          <div className="meter-mark" style={{ left: `${coverage.checkpoint * 100}%` }} title="Checkpoint" />
        </div>
        <p>
          <strong data-testid="coverage-verified-share">{pct(coverage.verifiedShare)}</strong> verified (
          {coverage.byGrade.verified} of {coverage.totalComplaints}, from {coverage.verifiedComplaintHomes} homes) vs the{' '}
          {pct(coverage.checkpoint)} checkpoint:{' '}
          <span className={coverage.passed ? 'ok-text' : 'error-text'}>{coverage.passed ? 'checkpoint met' : 'below checkpoint'}</span>.
        </p>
        <p className="muted small">
          Coverage is a checkpoint, not the decision. Meeting it only means enough is verified to look harder at what is
          missing; the checks below decide whether the comparison can be trusted.
        </p>
      </div>
    </div>
  );
}

export function Headline({ h, idPrefix = 'headline' }: { h: Investigation['headline']; idPrefix?: string }) {
  return (
    <div className="headline" data-testid={idPrefix}>
      <div className="headline-cell" data-testid={`${idPrefix}-revC`}>
        <span className="k">Rev C homes with a leak</span>
        <span className="big">{pct(h.revC.rate)}</span>
        <span className="muted">{h.revC.leakHomes} of {h.revC.verifiedHomes} verified homes</span>
      </div>
      <div className="headline-vs">vs</div>
      <div className="headline-cell" data-testid={`${idPrefix}-revB`}>
        <span className="k">Rev B homes with a leak</span>
        <span className="big">{pct(h.revB.rate)}</span>
        <span className="muted">{h.revB.leakHomes} of {h.revB.verifiedHomes} verified homes</span>
      </div>
      <div className="headline-cell gap" data-testid={`${idPrefix}-gap`}>
        <span className="k">Gap</span>
        <span className="big">{h.gapPoints.toFixed(1)}</span>
        <span className="muted">percentage points</span>
      </div>
    </div>
  );
}

export function CrewTable({ crews, headline, testId = 'crew-table' }: { crews: CrewRow[]; headline: Investigation['headline']; testId?: string }) {
  const sum = (f: (c: CrewRow) => number) => crews.reduce((s, c) => s + f(c), 0);
  const tC = { leak: sum((c) => c.revC.leakHomes), ver: sum((c) => c.revC.verifiedHomes) };
  const tB = { leak: sum((c) => c.revB.leakHomes), ver: sum((c) => c.revB.verifiedHomes) };
  const matches =
    tC.leak === headline.revC.leakHomes &&
    tC.ver === headline.revC.verifiedHomes &&
    tB.leak === headline.revB.leakHomes &&
    tB.ver === headline.revB.verifiedHomes;
  return (
    <div className="table-wrap">
      <table className="table" data-testid={testId}>
        <thead>
          <tr>
            <th>Crew (region)</th>
            <th className="r">Rev C: leak / verified</th>
            <th className="r">Share of rev C</th>
            <th className="r">Rev B: leak / verified</th>
            <th className="r">Share of rev B</th>
            <th className="c">Comparable</th>
            <th className="r">Gap</th>
          </tr>
        </thead>
        <tbody>
          {crews.map((c) => (
            <tr key={c.crewId} data-testid={`${testId}-${c.crewId}`}>
              <td>{c.crewName} ({c.region})</td>
              <td className="r mono">{rateText(c.revC)}</td>
              <td className={`r mono ${c.shareOfVerifiedRevC > 0.5 ? 'warn-cell' : ''}`}>{pct(c.shareOfVerifiedRevC)}</td>
              <td className="r mono">{rateText(c.revB)}</td>
              <td className={`r mono ${c.shareOfVerifiedRevB > 0.5 ? 'warn-cell' : ''}`}>{pct(c.shareOfVerifiedRevB)}</td>
              <td className="c">{c.comparable ? <span className="ok-text">Yes</span> : <span className="muted">No</span>}</td>
              <td className="r mono">{points(c.gapPoints)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr data-testid={`${testId}-total`}>
            <td>Total</td>
            <td className="r mono">{tC.leak} / {tC.ver} ({pct(tC.ver ? tC.leak / tC.ver : null)})</td>
            <td className="r mono">100%</td>
            <td className="r mono">{tB.leak} / {tB.ver} ({pct(tB.ver ? tB.leak / tB.ver : null)})</td>
            <td className="r mono">100%</td>
            <td />
            <td className="r mono">{points(headline.gapPoints)}</td>
          </tr>
        </tfoot>
      </table>
      {!matches && <p className="error-text small">Crew totals do not add up to the headline.</p>}
      <p className="muted small">
        Comparable = at least 20 verified homes on both revisions. Shares above 50% are highlighted. Each crew works mostly
        in one region, so this data cannot separate a crew effect from a regional one.
      </p>
    </div>
  );
}

export function ComplaintMix({ mix }: { mix: ComplaintMixRow[] }) {
  return (
    <div className="table-wrap">
      <table className="table" data-testid="complaint-mix">
        <thead>
          <tr>
            <th>Crew</th>
            <th className="r">Verified complaints</th>
            <th>Share of verified</th>
            <th className="r">Unverified complaints</th>
            <th>Share of unverified</th>
          </tr>
        </thead>
        <tbody>
          {mix.map((m) => (
            <tr key={m.crewId}>
              <td>{m.crewName}</td>
              <td className="r mono">{m.verifiedComplaints}</td>
              <td><ShareBar v={m.verifiedShare} kind="verified" /></td>
              <td className="r mono">{m.unverifiedComplaints}</td>
              <td><ShareBar v={m.unverifiedShare} kind="unknown" /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Unverified = inferred + modified + unknown + conflicting. If the two mixes differ, the verified set may not represent all complaints.</p>
    </div>
  );
}

function ShareBar({ v, kind }: { v: number; kind: string }) {
  return (
    <span className="share">
      <span className="bar-track sm"><span className={`bar bar-${kind}`} style={{ width: `${v * 100}%` }} /></span>
      <span className="mono">{pct(v)}</span>
    </span>
  );
}

export function CheckList({ checks, compact = false, testPrefix = 'check' }: { checks: CheckResult[]; compact?: boolean; testPrefix?: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return (
    <ol className="checks">
      {checks.map((c, i) => (
        <li key={c.id} className={`check ${c.status} effect-${c.effect}`} data-testid={`${testPrefix}-${c.id}`} data-status={c.status} data-effect={c.effect}>
          <div className="check-main">
            <span className={`status-badge ${c.status}`}>{c.status === 'pass' ? 'Pass' : 'Fail'}</span>
            <span className="check-name">{c.id === 'coverage' ? 'Checkpoint' : `${i}.`} {c.label || CHECK_NAME[c.id]}</span>
            {c.effect === 'blocks' && <span className="effect-tag blocks" data-testid={`${testPrefix}-${c.id}-effect`}>Blocks on its own</span>}
            {c.effect === 'context' && <span className="effect-tag context" data-testid={`${testPrefix}-${c.id}-effect`}>Context only</span>}
            <span className="check-metric mono">
              {formatMetric(c.id, c.metric)} <span className="muted">vs {formatThreshold(c.id, c.threshold)}</span>
            </span>
            {!compact && (
              <button className="link" aria-expanded={!!open[c.id]} onClick={() => setOpen((o) => ({ ...o, [c.id]: !o[c.id] }))}>
                {open[c.id] ? 'Hide details' : 'Details'}
              </button>
            )}
          </div>
          <p className="check-summary">{c.summary}</p>
          {c.basis && (
            <p className={`check-basis ${c.basis.qualifyingCrews < 2 ? 'thin' : ''}`} data-testid={`${testPrefix}-${c.id}-basis`} data-qualifying-crews={c.basis.qualifyingCrews}>
              {c.basis.note}
            </p>
          )}
          {!compact && open[c.id] && (
            <ul className="check-details" data-testid={`${testPrefix}-${c.id}-details`}>
              {c.details.map((d, j) => <li key={j}>{d}</li>)}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

export function OutcomeBadge({ decision, testId = 'decision-outcome' }: { decision: Decision; testId?: string }) {
  const candidate = decision.outcome === 'engineering_review_candidate';
  return (
    <span className={`outcome ${candidate ? 'candidate' : 'inconclusive'}`} data-testid={testId} data-outcome={decision.outcome}>
      {candidate ? `Candidate for engineering review${decision.candidateRevision ? ` (rev ${decision.candidateRevision})` : ''}` : 'Inconclusive'}
    </span>
  );
}

export function generatedAtLabel(inv: Investigation) {
  return <span className="muted small">Generated {time(inv.generatedAt)}</span>;
}

import { useMemo, useState } from 'react';
import { getApi } from '../api/client';
import type { CrewRow, EvidenceLink, Investigation, LinkCoverage, ScenarioId, ScenarioSummary, SourcesOverview } from '../api/types';
import { CHECK_NAME, pct } from '../format';
import { useAsync } from '../useAsync';
import EvidenceDrawer from './EvidenceDrawer';
import { CrewTable, OutcomeBadge } from './Sections';

interface Props {
  scenarioId: ScenarioId;
  scenarios: ScenarioSummary[];
  onSelectScenario: (id: ScenarioId) => void;
  onOpenSources: () => void;
  askLatencies: number[]; // live Ask AI answers in this browser session, ms
}

export default function AnalyticsView({ scenarioId, scenarios, onSelectScenario, onOpenSources, askLatencies }: Props) {
  const ids = scenarios.map((s) => s.id);
  const all = useAsync(
    () => (ids.length ? getApi().then((a) => Promise.all(ids.map((id) => a.getInvestigation(id)))) : Promise.resolve([] as Investigation[])),
    [ids.join(',')],
  );
  const links = useAsync(() => getApi().then((a) => a.getLinkCoverage(scenarioId)), [scenarioId]);
  const sources = useAsync(() => getApi().then((a) => a.getSources(scenarioId)), [scenarioId]);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const inv = all.data?.find((i) => i.scenarioId === scenarioId) ?? null;

  return (
    <div className="stack analytics" data-testid="analytics" data-scenario={scenarioId}>
      <p className="synthetic-note" data-testid="analytics-synthetic-note">
        <strong>Synthetic demo data.</strong> Pilot targets and ROI estimates come from the submission. This demo uses synthetic records.
      </p>

      <PilotScorecard inv={inv} askLatencies={askLatencies} />

      <section className="card" aria-labelledby="eq-title" data-testid="evidence-quality">
        <div className="card-head"><h2 id="eq-title">Evidence quality</h2><span className="muted small">Can each complaint be traced to the revision installed in that home?</span></div>
        {all.error && <p className="error-text" role="alert">{all.error}</p>}
        {inv && links.data ? <EvidenceQuality lc={links.data} onOpenComplaint={setEvidenceId} /> : !all.error && <p className="muted">Loading…</p>}
        {links.error && <p className="error-text" role="alert">{links.error}</p>}
        <SourceSyncStrip overview={sources.data} error={sources.error} onOpenSources={onOpenSources} />
      </section>

      <section className="card" aria-labelledby="crew-title" data-testid="crew-comparison">
        <div className="card-head"><h2 id="crew-title">Same leak rates, different decisions</h2></div>
        {all.data && all.data.length > 0 && inv ? (
          <CrewComparison key={inv.scenarioId} invs={all.data} inv={inv} scenarios={scenarios} onSelectScenario={onSelectScenario} />
        ) : (
          <p className="muted">Loading both scenarios…</p>
        )}
      </section>

      <RoiEstimate />

      {evidenceId && <EvidenceDrawer scenarioId={scenarioId} complaintId={evidenceId} onClose={() => setEvidenceId(null)} />}
    </div>
  );
}

// ---------------------------------------------------------------- evidence quality

const STATUS_LABEL: Record<EvidenceLink['status'], string> = {
  linked: 'Linked', inferred: 'Inferred', missing: 'Missing', conflicting: 'Conflicting', changed: 'Field change found', none_found: 'No field change',
};
const STATUS_ORDER: EvidenceLink['status'][] = ['linked', 'none_found', 'inferred', 'changed', 'conflicting', 'missing'];

const SOURCE_COVERAGE = [
  { source: 'Complaints system', evidence: 'Complaint matched to a home', step: 'complaint_to_home' },
  { source: 'Procore', evidence: 'Installed panel serial', step: 'home_to_installed_panel' },
  { source: 'NetSuite', evidence: 'Factory build record', step: 'panel_to_build_record' },
  { source: 'Arena PLM', evidence: 'Released design revision', step: 'build_to_plm_revision' },
  { source: 'SolidWorks PDM', evidence: 'Drawing linked to the release', step: 'release_to_drawing' },
] satisfies { source: string; evidence: string; step: EvidenceLink['step'] }[];

function EvidenceQuality({ lc, onOpenComplaint }: { lc: LinkCoverage; onOpenComplaint: (id: string) => void }) {
  const n = lc.totalComplaints;
  return (
    <>
      <div className="kpi-tiles">
        <div className="kpi-tile" data-testid="kpi-missing-build">
          <span className="k">Missing a build link</span>
          <span className="kpi-value mono">{lc.missingBuildLink}</span>
          <span className="small">of <span className="mono">{n}</span> complaints: no installed panel serial, so no NetSuite build to follow</span>
          <ExampleIds ids={lc.examples.missingBuild} onOpen={onOpenComplaint} testId="missing-build-example" />
        </div>
        <div className="kpi-tile" data-testid="kpi-missing-revision">
          <span className="k">Missing a revision link</span>
          <span className="kpi-value mono">{lc.missingRevisionLink}</span>
          <span className="small">of <span className="mono">{n}</span> complaints have no revision at all; <span className="mono">{lc.inferredRevisionLink}</span> more are inferred from build dates, not linked</span>
          <ExampleIds ids={lc.examples.missingRevision} onOpen={onOpenComplaint} testId="missing-revision-example" />
        </div>
        <div className="kpi-tile" data-testid="kpi-missing-drawing">
          <span className="k">Drawing link missing</span>
          <span className="kpi-value mono">{lc.missingDrawingLink}</span>
          <span className="small">complaints verified to an Arena release that has no SolidWorks drawing linked. They still count as verified.{lc.conflictingRevision > 0 && <> <span className="mono">{lc.conflictingRevision}</span> more have a NetSuite revision that conflicts with Arena.</>}</span>
          <ExampleIds ids={lc.examples.missingDrawing} onOpen={onOpenComplaint} testId="missing-drawing-example" />
        </div>
      </div>

      <h3 className="sub">What each source contributes</h3>
      <p className="muted small">Each percentage is the share of all {n} complaints with a linked record at that step. A complaint can link to more than one source.</p>
      <div className="source-coverage" aria-label="Evidence coverage by source" data-testid="source-coverage">
        {SOURCE_COVERAGE.map(({ step, source, evidence }) => {
          const linked = lc.steps.find((row) => row.step === step)?.counts.linked ?? 0;
          const share = n ? linked / n : 0;
          return (
            <div key={step} className="source-coverage-row">
              <div><strong>{source}</strong><span className="muted small">{evidence}</span></div>
              <div className="score-track" aria-hidden="true"><span style={{ width: pct(share, 2) }} /></div>
              <span className="source-metric"><strong>{n ? pct(share) : '—'}</strong> <span className="muted small">{linked} of {n}</span></span>
            </div>
          );
        })}
      </div>
      <p className="muted small">Procore and the field-issue Sheet also provide field-change notes. Those checks are shown in the link details below.</p>
      <details className="analytics-disclosure">
        <summary>See missing, inferred and conflicting links</summary>
      <h3 className="sub">Where the chain breaks</h3>
      <p className="muted small">Each row is one step of the evidence chain, across all {n} complaints. Hover or focus a segment for its count.</p>
      <ul className="link-funnel" data-testid="link-funnel" aria-label="Evidence chain steps">
        {lc.steps.map((s) => {
          const parts = STATUS_ORDER.filter((st) => s.counts[st] > 0);
          const summary = parts.map((st) => `${s.counts[st]} ${STATUS_LABEL[st].toLowerCase()}`).join(', ');
          return (
            <li key={s.step} className="funnel-row" data-testid={`funnel-${s.step}`}>
              <span className="funnel-label">{s.label}</span>
              <span className="funnel-bar" role="img" aria-label={`${s.label}: ${summary}`}>
                {parts.map((st) => (
                  <span key={st} className={`seg-${st}`} style={{ flexGrow: s.counts[st] }} title={`${STATUS_LABEL[st]}: ${s.counts[st]} of ${n}`} tabIndex={0} aria-label={`${STATUS_LABEL[st]}: ${s.counts[st]} of ${n}`} />
                ))}
              </span>
              <span className="funnel-summary small">{summary}</span>
            </li>
          );
        })}
      </ul>
      <div className="legend small" aria-hidden="true">
        {STATUS_ORDER.map((st) => <span key={st}><i className={`seg-${st}`} />{STATUS_LABEL[st]}</span>)}
      </div>
      </details>
    </>
  );
}

function ExampleIds({ ids, onOpen, testId }: { ids: string[]; onOpen: (id: string) => void; testId: string }) {
  if (!ids.length) return null;
  return (
    <span className="examples small">
      e.g.{' '}
      {ids.slice(0, 3).map((id) => (
        <button key={id} type="button" className="link mono" data-testid={testId} onClick={() => onOpen(id)} aria-label={`Open evidence chain for ${id}`}>{id}</button>
      ))}
    </span>
  );
}

function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ${m % 60} min ago`;
}

function SourceSyncStrip({ overview, error, onOpenSources }: { overview: SourcesOverview | null; error: string | null; onOpenSources: () => void }) {
  return (
    <>
      <h3 className="sub">Last successful sync, per source</h3>
      {error && <p className="error-text" role="alert">{error}</p>}
      {overview && (
        <ul className="sync-strip" data-testid="analytics-sync">
          {overview.sources.map((s) => {
            const state = s.sync && !s.sync.ok ? 'failed' : s.stale ? 'stale' : 'ok';
            const now = Date.parse(overview.serverTime);
            return (
              <li key={s.sourceSystem} className={`sync-tile ${state}`} data-testid={`analytics-sync-${s.sourceSystem}`} data-state={state}>
                <strong>{s.label}</strong>
                <span className="small">Synced {ago(s.sync?.lastSuccessAt, now)}</span>
                <span className={`src-status ${state}`}>{state === 'failed' ? 'Sync failed' : state === 'stale' ? 'Behind target' : 'Current'}</span>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="link small" onClick={onOpenSources}>View source status →</button>
    </>
  );
}

// ---------------------------------------------------------------- crew comparison

const W = 640, H = 340, M = { l: 56, r: 24, t: 18, b: 46 };
const PW = W - M.l - M.r, PH = H - M.t - M.b;

type Point = { crew: CrewRow; idx: number; homes: number; x: number; y: number; r: number };

function CrewComparison({ invs, inv, scenarios, onSelectScenario }: { invs: Investigation[]; inv: Investigation; scenarios: ScenarioSummary[]; onSelectScenario: (id: ScenarioId) => void }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const dominant = [...inv.crews].sort((a, b) => b.shareOfVerifiedRevC - a.shareOfVerifiedRevC)[0];
  const [selected, setSelected] = useState<string>(dominant.crewId);
  const [hover, setHover] = useState<string | null>(null);
  const sel = inv.crews.find((c) => c.crewId === selected) ?? dominant;
  const maxShare = inv.thresholds.maxCrewShare;

  const allCrews = invs.flatMap((i) => i.crews);
  const gaps = allCrews.map((c) => c.gapPoints).filter((g): g is number => g !== null);
  // same axes for both scenarios, so switching doesn't rescale the chart
  const yMin = Math.min(-5, Math.floor(Math.min(...gaps) / 5) * 5);
  const yMax = Math.max(25, Math.ceil(Math.max(...gaps, inv.headline.gapPoints) / 5) * 5);
  const maxHomes = Math.max(...allCrews.map((c) => c.revC.verifiedHomes + c.revB.verifiedHomes));
  const sx = (share: number) => M.l + share * PW;
  const sy = (g: number) => M.t + ((yMax - g) / (yMax - yMin)) * PH;
  const sr = (homes: number) => 6 + 20 * Math.sqrt(homes / maxHomes);

  const points: Point[] = useMemo(
    () => inv.crews.flatMap((crew, idx) => (crew.gapPoints === null ? [] : [{ crew, idx, homes: crew.revC.verifiedHomes + crew.revB.verifiedHomes, x: sx(crew.shareOfVerifiedRevC), y: sy(crew.gapPoints), r: sr(crew.revC.verifiedHomes + crew.revB.verifiedHomes) }])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inv],
  );
  const unplotted = inv.crews.filter((c) => c.gapPoints === null);
  // crews that land on the same spot share one direct label
  const labelGroups: Point[][] = [];
  for (const p of points) {
    const g = labelGroups.find((grp) => Math.hypot(grp[0].x - p.x, grp[0].y - p.y) < 6);
    if (g) g.push(p); else labelGroups.push([p]);
  }
  // keep direct labels at least 16px apart vertically (positions of the marks are untouched)
  const labelY = labelGroups.map((g) => g[0].y + 4);
  const order = labelY.map((_, i) => i).sort((a, b) => labelY[a] - labelY[b]);
  for (let k = 1; k < order.length; k++) {
    const prev = labelY[order[k - 1]], cur = order[k];
    if (labelY[cur] - prev < 16) labelY[cur] = prev + 16;
  }
  const yTicks: number[] = [];
  for (let v = yMin; v <= yMax; v += 5) yTicks.push(v);
  const tip = hover ? points.find((p) => p.crew.crewId === hover) : null;
  const coincident = labelGroups.filter((g) => g.length > 1);

  return (
    <>
      <div className="scenario-cards" role="radiogroup" aria-label="Scenario for the crew comparison">
        {invs.map((i) => {
          const s = scenarios.find((x) => x.id === i.scenarioId);
          const on = i.scenarioId === inv.scenarioId;
          return (
            <button key={i.scenarioId} type="button" role="radio" aria-checked={on} className={`scenario-card${on ? ' on' : ''}`} data-testid={`analytics-scenario-${i.scenarioId}`} onClick={() => onSelectScenario(i.scenarioId)}>
              <span className="sc-name">{s?.name ?? i.scenarioId}</span>
              <span className="small" data-testid={`compare-headline-${i.scenarioId}`}>
                Rev C <span className="mono">{i.headline.revC.leakHomes} of {i.headline.revC.verifiedHomes}</span> ({pct(i.headline.revC.rate)}) vs rev B <span className="mono">{i.headline.revB.leakHomes} of {i.headline.revB.verifiedHomes}</span> ({pct(i.headline.revB.rate)})
              </span>
              <OutcomeBadge decision={i.decision} testId={`compare-outcome-${i.scenarioId}`} />
            </button>
          );
        })}
      </div>

      <p className="decision-line" data-testid="analytics-decision">
        {inv.decision.outcome === 'engineering_review_candidate'
          ? <>Verified homes are spread across crews and the rev C gap holds inside each comparable crew, so <strong>all checks pass</strong> and rev {inv.decision.candidateRevision} goes to engineering review.</>
          : <><strong>{dominant.crewName}</strong> installed {pct(dominant.shareOfVerifiedRevC)} of verified rev C homes (limit {pct(maxShare)}), so the overall gap mostly measures that crew. Blocked by {inv.decision.blockingChecks.map((c) => CHECK_NAME[c]).join(', ')}; the next step is a field-ops installation check, not a change request.</>}
      </p>

      <div className="viz-toolbar">
        <div className="segmented sm" role="group" aria-label="Show crews as">
          <button type="button" className={view === 'chart' ? 'seg active' : 'seg'} aria-pressed={view === 'chart'} data-testid="crew-view-chart" onClick={() => setView('chart')}>Chart</button>
          <button type="button" className={view === 'table' ? 'seg active' : 'seg'} aria-pressed={view === 'table'} data-testid="crew-view-table" onClick={() => setView('table')}>Table</button>
        </div>
        <div className="crew-legend" role="group" aria-label="Inspect a crew">
          {inv.crews.map((c, i) => (
            <button key={c.crewId} type="button" className={`legend-chip${selected === c.crewId ? ' on' : ''}`} aria-pressed={selected === c.crewId} data-testid={`crew-chip-${c.crewId}`}
              onClick={() => setSelected(c.crewId)} onMouseEnter={() => setHover(c.crewId)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(c.crewId)} onBlur={() => setHover(null)}>
              <i className={`crew-swatch crew-${i + 1}`} />{c.crewName} · {c.region}
            </button>
          ))}
        </div>
      </div>

      <div className="crew-viz">
        {view === 'chart' ? (
          <div className="bubble-wrap" data-testid="crew-bubble-chart">
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby="bubble-title bubble-desc" className="bubble-chart">
              <title id="bubble-title">Crew share of verified rev C homes against the rev C minus rev B leak-rate gap</title>
              <desc id="bubble-desc">
                {points.map((p) => `${p.crew.crewName}: ${pct(p.crew.shareOfVerifiedRevC)} of verified rev C homes, gap ${p.crew.gapPoints!.toFixed(1)} points, ${p.homes} verified homes.`).join(' ')}
              </desc>
              {/* dominance zone */}
              <rect x={sx(maxShare)} y={M.t} width={sx(1) - sx(maxShare)} height={PH} className="zone-dominant" />
              <text x={sx(1) - 6} y={M.t + 14} textAnchor="end" className="zone-label">One crew dominates (&gt; {pct(maxShare)})</text>
              {yTicks.map((v) => (
                <g key={v}>
                  <line x1={M.l} x2={M.l + PW} y1={sy(v)} y2={sy(v)} className={v === 0 ? 'axis-zero' : 'grid'} />
                  <text x={M.l - 8} y={sy(v) + 4} textAnchor="end" className="tick">{v > 0 ? `+${v}` : v}</text>
                </g>
              ))}
              {[0, 0.25, 0.5, 0.75, 1].map((v) => (
                <text key={v} x={sx(v)} y={M.t + PH + 18} textAnchor="middle" className="tick">{pct(v)}</text>
              ))}
              <line x1={M.l} x2={M.l + PW} y1={sy(inv.headline.gapPoints)} y2={sy(inv.headline.gapPoints)} className="ref-headline" />
              <text x={sx(maxShare) - 8} y={sy(inv.headline.gapPoints) - 6} textAnchor="end" className="ref-label">Overall gap +{inv.headline.gapPoints.toFixed(1)} pts (both scenarios)</text>
              <text x={M.l + PW / 2} y={H - 6} textAnchor="middle" className="axis-title">Crew's share of verified rev C homes</text>
              <text transform={`translate(14 ${M.t + PH / 2}) rotate(-90)`} textAnchor="middle" className="axis-title">Rev C − rev B leak rate (pts)</text>
              {points.map((p) => (
                <g key={p.crew.crewId}
                  className={`bubble crew-${p.idx + 1}${p.crew.comparable ? '' : ' not-comparable'}${selected === p.crew.crewId ? ' selected' : ''}`}
                  data-testid={`bubble-${p.crew.crewId}`}
                  tabIndex={0}
                  role="button"
                  aria-pressed={selected === p.crew.crewId}
                  aria-label={`${p.crew.crewName} ${p.crew.region}: ${pct(p.crew.shareOfVerifiedRevC)} of verified rev C homes, gap ${p.crew.gapPoints!.toFixed(1)} points, ${p.homes} verified homes${p.crew.comparable ? '' : ', not comparable'}. Press Enter to inspect.`}
                  onClick={() => setSelected(p.crew.crewId)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(p.crew.crewId); } }}
                  onMouseEnter={() => setHover(p.crew.crewId)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(p.crew.crewId)} onBlur={() => setHover(null)}>
                  <circle cx={p.x} cy={p.y} r={p.r + 8} className="hit" />
                  <circle cx={p.x} cy={p.y} r={p.r} className="mark" />
                </g>
              ))}
              {labelGroups.map((g, gi) => {
                const p = g[0];
                const right = p.x < M.l + PW * 0.7;
                return (
                  <text key={p.crew.crewId} x={right ? p.x + p.r + 6 : p.x - p.r - 6} y={labelY[gi]} textAnchor={right ? 'start' : 'end'} className="direct-label">
                    {g.map((q) => q.crew.crewName).join(' · ')}{g.length > 1 ? ' (overlap)' : ''}
                  </text>
                );
              })}
            </svg>
            {tip && (
              <div className="viz-tooltip" role="presentation" style={{ left: `${(tip.x / W) * 100}%`, top: `${((tip.y - tip.r) / H) * 100}%` }} data-testid="bubble-tooltip">
                <strong>{tip.crew.crewName} · {tip.crew.region}</strong>
                <span>Share of verified rev C: <b className="mono">{pct(tip.crew.shareOfVerifiedRevC, 1)}</b></span>
                <span>Gap: <b className="mono">{tip.crew.gapPoints! >= 0 ? '+' : ''}{tip.crew.gapPoints!.toFixed(1)} pts</b></span>
                <span>Verified homes: <b className="mono">{tip.homes}</b></span>
              </div>
            )}
            <p className="muted small chart-note">
              Bubble area = verified homes in that crew (rev C + rev B). Hollow, dashed bubbles have fewer than {inv.thresholds.minHomesPerRevisionPerCrew} verified homes on a revision, so their gap is not comparable.
              {coincident.length > 0 && <> {coincident.map((g) => g.map((p) => p.crew.crewName).join(' and ')).join('; ')} have identical values and sit on the same spot.</>}
              {unplotted.length > 0 && <> Not plotted (no gap without both revisions): {unplotted.map((c) => c.crewName).join(', ')}.</>}
            </p>
          </div>
        ) : (
          <div data-testid="crew-table-view">
            <CrewTable crews={inv.crews} headline={inv.headline} testId="analytics-crew-table" />
          </div>
        )}

        <aside className="crew-inspect" aria-live="polite" data-testid="crew-inspect" data-crew={sel.crewId}>
          <span className="k">Exact counts</span>
          <h3>{sel.crewName} · {sel.region}</h3>
          <dl className="kv">
            <dt>Rev C</dt><dd><span className="mono" data-testid="inspect-revC">{sel.revC.leakHomes} of {sel.revC.verifiedHomes}</span> homes with a leak ({pct(sel.revC.rate, 1)})</dd>
            <dt>Rev B</dt><dd><span className="mono" data-testid="inspect-revB">{sel.revB.leakHomes} of {sel.revB.verifiedHomes}</span> homes with a leak ({pct(sel.revB.rate, 1)})</dd>
            <dt>Gap</dt><dd className="mono" data-testid="inspect-gap">{sel.gapPoints === null ? '—' : `${sel.gapPoints >= 0 ? '+' : ''}${sel.gapPoints.toFixed(1)} pts`}</dd>
            <dt>Share of verified rev C</dt><dd><span className="mono" data-testid="inspect-share">{pct(sel.shareOfVerifiedRevC, 1)}</span> ({sel.revC.verifiedHomes} of {inv.headline.revC.verifiedHomes})</dd>
            <dt>Share of verified rev B</dt><dd className="mono">{pct(sel.shareOfVerifiedRevB, 1)}</dd>
            <dt>Comparable</dt><dd>{sel.comparable ? `Yes: ${inv.thresholds.minHomesPerRevisionPerCrew}+ verified homes on both revisions` : `No: fewer than ${inv.thresholds.minHomesPerRevisionPerCrew} verified homes on a revision`}</dd>
          </dl>
        </aside>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- pilot KPIs and ROI

function NumberField({ id, label, value, onChange, min = 0, step = 1, prefix, suffix, hint }: { id: string; label: string; value: number; onChange: (v: number) => void; min?: number; step?: number; prefix?: string; suffix?: string; hint: string }) {
  return (
    <div className="roi-field">
      <label htmlFor={id}>{label}</label>
      <div className="roi-input">
        {prefix && <span aria-hidden="true">{prefix}</span>}
        <input id={id} data-testid={id} type="number" inputMode="decimal" min={min} step={step} value={Number.isFinite(value) ? value : ''} aria-describedby={`${id}-hint`}
          onChange={(e) => onChange(e.target.value === '' ? NaN : Math.max(min, Number(e.target.value)))} />
        {suffix && <span aria-hidden="true">{suffix}</span>}
      </div>
      <span className="muted small" id={`${id}-hint`}>{hint}</span>
    </div>
  );
}

const money = (v: number) => `${v < 0 ? '−' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`;

function PilotScorecard({ inv, askLatencies }: { inv: Investigation | null; askLatencies: number[] }) {
  const sorted = [...askLatencies].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = !sorted.length ? null : sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;

  return (
    <section className="card" aria-labelledby="pilot-title" data-testid="pilot">
      <div className="card-head"><h2 id="pilot-title">Pilot scorecard</h2><span className="muted small">Day-90 targets from the Veev submission</span></div>
      <div className="score-grid">
        <article className="score-feature" data-testid="kpi-verified-coverage">
          <h3>Verified revision coverage</h3>
          <p className="score-now"><strong>{inv ? pct(inv.coverage.verifiedShare) : '—'}</strong><span>{inv ? `${inv.coverage.byGrade.verified} of ${inv.coverage.totalComplaints} demo complaints` : 'Waiting for scenario data'}</span></p>
          <div className="score-track" role="img" aria-label={`Demo coverage ${inv ? pct(inv.coverage.verifiedShare) : 'pending'}, proposed target 80%`}>
            <span style={{ width: inv ? pct(inv.coverage.verifiedShare, 2) : '0%' }} />
            <i className="score-target" style={{ left: '80%' }} />
          </div>
          <p className="score-scale small"><span>0%</span><strong>80% pilot target</strong><span>100%</span></p>
        </article>
        <div className="score-secondary">
          <article><h3>Time to accepted answer</h3><strong>Under 1 hour</strong><span>Median target · measured in pilot</span></article>
          <article><h3>Sheet reconciliation</h3><strong>50% less time</strong><span>Target · about 12 hours/week assumed today</span></article>
          <article><h3>Adoption</h3><strong>80% or more</strong><span>Of new pilot leak investigations</span></article>
          <article><h3>Answer quality</h3><strong>9 in 10 claims</strong><span>Supported by cited records</span></article>
          <article><h3>Net capacity value</h3><strong>+$1,050/mo</strong><a href="#roi-title">Estimated · try the ROI calculator</a></article>
          <article><h3>Safety</h3><strong>Zero incidents</strong><span>Agent writes or restricted data exposure</span></article>
        </div>
      </div>
      <details className="analytics-disclosure">
        <summary>How we measure these KPIs</summary>
      <div className="table-scroll">
        <table className="table kpi-table" data-testid="kpi-table">
          <thead><tr><th scope="col">KPI</th><th scope="col">Baseline (weeks 1–2)</th><th scope="col">Target (day 90)</th><th scope="col">How we measure it</th><th scope="col">Demo preview</th></tr></thead>
          <tbody>
            <tr data-testid="kpi-row-time">
              <th scope="row">Time to answer a complaint question</th>
              <td>Time PMs answering 10 sampled questions by hand across the systems. Assumed to take days.</td>
              <td>Under 1 hour (median), with every claim cited</td>
              <td>Audit-log timestamps from question to PM acceptance, plus a citation spot-check</td>
              <td>{median !== null ? <>Model response only: <span className="mono">{(median / 1000).toFixed(1)} s</span> median across {sorted.length} live replies this session.</> : 'PM acceptance time is measured in the pilot. Ask AI can show model response time here.'}</td>
            </tr>
            <tr data-testid="kpi-row-coverage">
              <th scope="row">Verified revision coverage</th>
              <td>Share of leak complaints traced to the installed revision at the first data load</td>
              <td>At least 80% (proposed). Below 50%, improve coverage and withhold a revision recommendation.</td>
              <td>Daily from the serving views. Track panel-serial capture per crew.</td>
              <td>{inv ? <><span className="mono">{pct(inv.coverage.verifiedShare)}</span> ({inv.coverage.byGrade.verified} of {inv.coverage.totalComplaints} synthetic complaints)</> : 'Waiting for scenario data'}</td>
            </tr>
            <tr data-testid="kpi-row-reconciliation">
              <th scope="row">Sheet reconciliation time</th>
              <td>Two-week time log for the field-issue Sheet. Assumed about 12 hours per week.</td>
              <td>Reduce by 50%, then retire the Sheet with owner sign-off</td>
              <td>Weekly time log and count of rows the daily reconciliation cannot match automatically</td>
              <td>Not measured in this demo</td>
            </tr>
            <tr data-testid="kpi-row-adoption">
              <th scope="row">Adoption</th>
              <td>0</td>
              <td>Pilot PM and field lead use the platform for at least 80% of new leak investigations</td>
              <td>Review usage and audit logs weekly</td>
              <td>Measured in the live pilot</td>
            </tr>
            <tr data-testid="kpi-row-quality">
              <th scope="row">Answer quality</th>
              <td>First two weeks of sampled answers</td>
              <td>At least 9 in 10 sampled claims supported by their cited record</td>
              <td>Check a weekly sample of reports against source records</td>
              <td>Open View evidence in Ask AI to inspect citations. Pilot claim review is measured separately.</td>
            </tr>
            <tr data-testid="kpi-row-value">
              <th scope="row">Net capacity value</th>
              <td>$0 from the platform</td>
              <td>Estimated +$1,050 per month at assumed pilot volume</td>
              <td>Compare time for paired tasks, multiply time saved by the loaded hourly rate, then subtract actual operating spend</td>
              <td><a href="#roi-title">Try the ROI calculator</a></td>
            </tr>
            <tr data-testid="kpi-row-safety">
              <th scope="row">Safety</th>
              <td>0 platform events before launch</td>
              <td>Zero agent writes, zero unmasked personal data shown, and zero cost data shown to people without access</td>
              <td>Review audit entries, policy denials, and personal-data scan results</td>
              <td>Activity shows demo audit entries. Incident rates are measured in the pilot.</td>
            </tr>
          </tbody>
        </table>
      </div>
      </details>
    </section>
  );
}

function RoiEstimate() {
  const [perMonth, setPerMonth] = useState(20);
  const [minutes, setMinutes] = useState(90);
  const [hourly, setHourly] = useState(85);
  const [opCost, setOpCost] = useState(1500);
  const valid = [perMonth, minutes, hourly, opCost].every(Number.isFinite);
  const hours = valid ? (perMonth * minutes) / 60 : 0;
  const gross = hours * hourly;
  const net = gross - opCost;
  const breakEven = valid && minutes > 0 && hourly > 0 ? Math.ceil(opCost / ((minutes / 60) * hourly)) : null;
  return (
    <section className="card" aria-labelledby="roi-title">
      <div className="card-head"><h2 id="roi-title">ROI estimate</h2></div>
      <p className="assumption-note" data-testid="roi-assumptions">
        <strong>Assumptions, not measurements.</strong> These inputs are placeholders to change. None are Veev figures; replace them with the weeks 1–2 baseline.
      </p>
      <div className="roi" role="group" aria-labelledby="roi-title">
        <div className="roi-inputs">
          <NumberField id="roi-investigations" label="Investigations per month" value={perMonth} onChange={setPerMonth} hint="Assumed. Count from the complaints system in weeks 1–2." />
          <NumberField id="roi-minutes" label="Minutes saved per investigation" value={minutes} onChange={setMinutes} step={5} hint="Assumed. Baseline time minus pilot time." />
          <NumberField id="roi-hourly" label="Loaded hourly cost" value={hourly} onChange={setHourly} prefix="$" hint="Assumed. Salary plus overhead, per hour." />
          <NumberField id="roi-opcost" label="Monthly operating cost" value={opCost} onChange={setOpCost} step={100} prefix="$" hint="Assumed. Model usage, hosting, and upkeep time." />
        </div>
        <div className="roi-results" aria-live="polite" data-testid="roi-results">
          {valid ? (
            <>
              <div className="roi-stat"><span className="k">Hours saved per month</span><span className="kpi-value mono" data-testid="roi-hours">{hours.toLocaleString('en-US', { maximumFractionDigits: 1 })}</span><span className="muted small">{perMonth} × {minutes} min ÷ 60</span></div>
              <div className="roi-stat"><span className="k">Value of time saved</span><span className="mono" data-testid="roi-gross">{money(gross)}</span><span className="muted small">hours × {money(hourly)}</span></div>
              <div className={`roi-stat ${net >= 0 ? 'pos' : 'neg'}`}><span className="k">Net monthly savings</span><span className="kpi-value mono" data-testid="roi-net">{money(net)}</span><span className="muted small">value − {money(opCost)} operating cost</span></div>
              <p className="muted small" data-testid="roi-breakeven">{breakEven !== null ? `Breaks even at ${breakEven} investigations a month with these assumptions.` : 'Set minutes saved and hourly cost above 0 to see the break-even point.'}</p>
            </>
          ) : (
            <p className="error-text" role="alert">Enter a number in every field.</p>
          )}
          <p className="tag-estimate small">Estimate from assumptions · not a measured Veev result</p>
        </div>
      </div>
    </section>
  );
}

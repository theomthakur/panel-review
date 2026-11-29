import LoadingState from "./LoadingState";
import { useEffect, useRef, useState } from 'react';
import type { Investigation, ScenarioId, SessionMode } from '../api/types';
import type { AsyncState } from '../useAsync';
import { CHECK_NAME, pct, time } from '../format';
import { CheckList, ComplaintMix, CoveragePanel, CrewTable, FreshnessStrip, OutcomeBadge } from './Sections';
import NarrativePanel from './NarrativePanel';
import NextStepPanel from './NextStepPanel';
import Modal from './Modal';
import TraceChain, { TraceResult } from './TraceChain';
import { getApi } from '../api/client';
import { useAsync } from '../useAsync';
import type { EvidenceChain, LinkStep } from '../api/types';

// Procore install -> NetSuite build -> Arena release -> SolidWorks drawing.
const DESIGN_STEPS: LinkStep[] = ['home_to_installed_panel', 'panel_to_build_record', 'build_to_plm_revision', 'release_to_drawing'];

export type EvidenceSection = 'coverage' | 'trace' | 'checks' | 'crews';

interface Props {
  scenarioId: ScenarioId;
  state: AsyncState<Investigation | null>;
  onSessionChange?: (mode: SessionMode | null) => void;
  // From Ask AI: show a cited record (in the evidence panel, or a card on the page), with a way back.
  focus?: { section: EvidenceSection | null; highlight: string; nonce: number } | null;
  onBackToAsk?: () => void;
  // From Ask AI: open the server-allowed request in the usual preview-and-confirm flow.
  startRequest?: { kind: 'cr' | 'fo'; nonce: number } | null;
}

const SECTIONS: { id: EvidenceSection; label: string }[] = [
  { id: 'coverage', label: 'Complaints we could verify' },
  { id: 'trace', label: 'Follow one complaint' },
  { id: 'checks', label: 'Decision checks' },
  { id: 'crews', label: 'Crew breakdown' },
];

export default function InvestigationView({ scenarioId, state, onSessionChange, focus, onBackToAsk, startRequest }: Props) {
  const [evidenceOpen, setEvidenceOpen] = useState<EvidenceSection | null>(focus?.section ?? null);
  const [highlight, setHighlight] = useState<string | null>(focus?.highlight ?? null); // data-testid of the cited row
  const evidenceButton = useRef<HTMLButtonElement>(null);
  const inv = state.data;
  const traceId = inv?.scenarioId === scenarioId ? inv.traceComplaintId : null;
  // Loaded when the evidence panel opens, from the same snapshot as the investigation.
  const trace = useAsync<EvidenceChain | null>(
    () => (traceId && evidenceOpen ? getApi().then((a) => a.getEvidence(scenarioId, traceId)) : Promise.resolve(null)),
    [traceId, evidenceOpen !== null, inv?.evidenceVersion],
  );

  useEffect(() => {
    if (!focus) return;
    setEvidenceOpen(focus.section);
    setHighlight(focus.highlight);
  }, [focus?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (startRequest) setEvidenceOpen(null);
  }, [startRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  // Scroll to and briefly highlight the record a citation points at.
  useEffect(() => {
    if (!highlight) return;
    const t0 = window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="${highlight}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.classList.add('cited-highlight');
      el.setAttribute('data-cited', 'true');
    }, 50);
    const t1 = window.setTimeout(() => document.querySelector(`[data-testid="${highlight}"]`)?.classList.remove('cited-highlight'), 2600);
    return () => { window.clearTimeout(t0); window.clearTimeout(t1); };
  }, [highlight, evidenceOpen, inv]);

  if (state.error) {
    return (
      <div className="card error-card" role="alert">
        <p>Could not load the investigation: {state.error}</p>
        <button className="btn" onClick={state.reload}>Retry</button>
      </div>
    );
  }
  if (!inv || inv.scenarioId !== scenarioId) return <LoadingState label="Loading investigation…" />;

  const d = inv.decision;
  const h = inv.headline;
  const candidate = d.outcome === 'engineering_review_candidate';
  const dominant = [...inv.crews].sort((a, b) => b.shareOfVerifiedRevC - a.shareOfVerifiedRevC)[0];
  const failedSync = inv.sources.filter((s) => s.sync && !s.sync.ok);
  const backToAsk = onBackToAsk && highlight ? (
    <button className="btn back-to-ask" data-testid="back-to-ask" onClick={onBackToAsk}>← Back to your Ask AI answer</button>
  ) : null;

  return (
    <div className="stack investigation" data-testid="investigation" data-scenario={inv.scenarioId}>
      <p className="question-line" data-testid="question"><span className="k">The question</span> {inv.question}</p>
      {backToAsk && !evidenceOpen && backToAsk}

      <div className="summary-grid">
        <section className="card summary-card" data-testid="headline" aria-labelledby="found-title">
          <span className="step-num" aria-hidden="true">1</span>
          <h2 id="found-title">What we found</h2>
          <p className="summary-lead">Rev C homes have leaked more often than rev B homes.</p>
          <div className="rate-pair">
            <div data-testid="headline-revC"><span className="big rate-c">{pct(h.revC.rate)}</span><span className="small">rev C · {h.revC.leakHomes} of {h.revC.verifiedHomes} homes</span></div>
            <div data-testid="headline-revB"><span className="big">{pct(h.revB.rate)}</span><span className="small">rev B · {h.revB.leakHomes} of {h.revB.verifiedHomes} homes</span></div>
          </div>
          <p className="muted small">Homes we can trace to the revision installed. Based on {inv.coverage.byGrade.verified} of {inv.coverage.totalComplaints} complaints ({pct(inv.coverage.verifiedShare)}).</p>
        </section>

        <section className={`card summary-card finding ${candidate ? 'candidate' : 'inconclusive'}`} data-testid="decision" aria-labelledby="matters-title">
          <span className="step-num" aria-hidden="true">2</span>
          <h2 id="matters-title">Why it matters</h2>
          <OutcomeBadge decision={d} />
          <p className="summary-lead">
            {candidate
              ? 'The gap shows up inside every crew, not just overall, so it points at the rev C design rather than at who installed it.'
              : `${dominant.crewName} installed ${pct(dominant.shareOfVerifiedRevC)} of the rev C homes we can verify, so the gap may come from how that crew installs, not from the design.`}
          </p>
          <p className="small">
            {candidate
              ? 'This shows association, not proof of cause. Engineering also checks supplier batches and factory changes.'
              : 'We are not naming a revision for a design change.'}
          </p>
          {!candidate && (
            <p className="small muted" data-testid="failed-checks">
              <span data-testid="blocking-checks">Blocked by: {d.blockingChecks.map((c) => CHECK_NAME[c]).join(', ')}</span>
              {d.contextChecks.length > 0 && <span data-testid="context-checks"> · Context only (one qualifying crew): {d.contextChecks.map((c) => CHECK_NAME[c]).join(', ')}</span>}
            </p>
          )}
          {failedSync.length > 0 && (
            <p className="small warn-text" data-testid="decision-sync-warning">
              {failedSync.map((s) => s.label).join(', ')} couldn't be synced; this uses the last good data.
            </p>
          )}
        </section>

        <div className="summary-next" data-testid="next-step-card">
          <span className="step-num" aria-hidden="true">3</span>
          <NextStepPanel investigation={inv} onSessionChange={onSessionChange} startRequest={startRequest} />
        </div>
      </div>

      <div className="evidence-bar">
        <button ref={evidenceButton} className="btn btn-evidence" data-testid="view-evidence" onClick={() => setEvidenceOpen('coverage')} aria-haspopup="dialog">
          View evidence
        </button>
        <span className="muted small">How many complaints we could verify, one complaint traced back to its drawing, the decision checks, and the crew breakdown.</span>
      </div>

      {evidenceOpen && (
        <Modal
          title="Evidence behind this finding"
          variant="drawer"
          testId="evidence-panel"
          onClose={() => {
            setEvidenceOpen(null);
            requestAnimationFrame(() => evidenceButton.current?.focus());
          }}
        >
          <div className="stack-sm evidence-panel">
            {backToAsk}
            <nav className="panel-jump" aria-label="Evidence sections">
              {SECTIONS.map((s) => (
                <button key={s.id} type="button" className={`chip${evidenceOpen === s.id ? ' on' : ''}`} data-testid={`detail-${s.id}`}
                  aria-current={evidenceOpen === s.id ? 'true' : undefined}
                  onClick={() => { setEvidenceOpen(s.id); document.getElementById(`ev-${s.id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }}>
                  {s.label}
                </button>
              ))}
            </nav>

            <section id="ev-coverage" aria-labelledby="ev-coverage-h">
              <h3 id="ev-coverage-h">Complaints we could verify</h3>
              <CoveragePanel coverage={inv.coverage} />
              <h4 className="sub">Data sources</h4>
              <FreshnessStrip sources={inv.sources} />
            </section>

            <section id="ev-trace" aria-labelledby="ev-trace-h" data-testid="design-trace">
              <h3 id="ev-trace-h">Follow one complaint back to the drawing</h3>
              <p className="muted small">
                Complaint <span className="mono">{inv.traceComplaintId}</span>: Procore says which panel was installed, NetSuite which revision the factory built,
                Arena PLM which design was released (parts list and change order), and SolidWorks PDM which drawing file version belongs to that release. Sample records only.
              </p>
              {trace.error && <p className="error-text" role="alert">{trace.error}</p>}
              {!trace.data && !trace.error && <p className="muted small">Loading the trace…</p>}
              {trace.data && (
                <>
                  <TraceResult chain={trace.data} />
                  <TraceChain chain={trace.data} steps={DESIGN_STEPS} testId="design-trace-chain" />
                </>
              )}
            </section>

            <section id="ev-checks" aria-labelledby="ev-checks-h" data-testid="checks">
              <h3 id="ev-checks-h">Decision checks</h3>
              <p className="muted small">The coverage checkpoint, then four checks. These decide whether a revision can be named.</p>
              <CheckList checks={inv.checks} />
            </section>

            <section id="ev-crews" aria-labelledby="ev-crews-h">
              <h3 id="ev-crews-h">Crew breakdown</h3>
              <CrewTable crews={inv.crews} headline={inv.headline} />
              <h4 className="sub">Complaint mix by crew</h4>
              <ComplaintMix mix={inv.complaintMix} />
            </section>

            <details className="panel-report">
              <summary>Written report with citations</summary>
              <NarrativePanel narrative={inv.narrative} />
              <p className="muted small">Generated {time(inv.generatedAt)}</p>
            </details>
          </div>
        </Modal>
      )}
    </div>
  );
}

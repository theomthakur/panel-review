import { useEffect, useRef, useState } from 'react';
import './review-resources.css';

type DiagramNode = { title: string; detail: string; logo?: string; mark?: string; lightLogo?: boolean };

const DIAGRAM_LANES: {
  title: string;
  detail: string;
  linked?: boolean;
  nodes: DiagramNode[];
}[] = [
  {
    title: 'Bring the records together',
    detail: 'Each source owns a different part of the evidence.',
    nodes: [
      { title: 'Complaints system', mark: 'IN', detail: 'API or export provides leak reports and home references.' },
      { title: 'Procore', logo: 'procore.svg', detail: 'API sync adds installed panels, crews, and field changes.' },
      { title: 'NetSuite', logo: 'netsuite.svg', lightLogo: true, detail: 'API sync matches panel serials to factory BOMs.' },
      { title: 'Arena PLM', logo: 'arena.png', detail: 'Replicated revision history shows which design was released.' },
      { title: 'Google Sheets', logo: 'sheets.svg', detail: 'Read-only sync brings in field notes during migration.' },
      { title: 'SolidWorks PDM', logo: 'solidworks.png', lightLogo: true, detail: 'The demo links Arena releases to mock drawing versions.' },
    ],
  },
  {
    title: 'Build usable evidence',
    detail: 'The proposed Postgres layer links and grades the records.',
    linked: true,
    nodes: [
      { title: 'Restricted staging', logo: 'postgresql.svg', detail: 'Keep original payloads with their source versions and timestamps.' },
      { title: 'Link and redact', mark: 'JOIN', detail: 'Match complaint → home → panel → build → revision. Flag gaps for the owner.' },
      { title: 'Secured views', mark: 'RLS', detail: 'Apply row and column permissions. Compute rates and decision checks.' },
    ],
  },
  {
    title: 'Investigate a leak',
    detail: 'From a PM’s question to a cited finding.',
    linked: true,
    nodes: [
      { title: 'Panel Review', logo: 'react.svg', detail: 'The PM asks a question with their project and region access.' },
      { title: 'Read-only MCP gateway', mark: 'MCP', detail: 'The agent reads scoped evidence. The gateway checks citations and logs actions.' },
      { title: 'Cited finding', mark: '✓', detail: 'Show the counts, source records and gaps behind the recommendation.' },
    ],
  },
  {
    title: 'Choose the next action',
    detail: 'The PM acts on the finding. Engineering owns BOM approval.',
    nodes: [
      { title: 'Field operations', mark: 'OPS', detail: 'If the result is inconclusive, check installation and record findings in Procore.' },
      { title: 'Engineering review', mark: 'ECR', detail: 'If the checks pass, the PM previews and confirms a draft. Engineering approves and releases through PLM.' },
    ],
  },
];

export function SystemDiagram() {
  return (
    <ol className="system-flow" aria-label="Proposed system architecture">
      {DIAGRAM_LANES.map((lane, index) => (
        <li className="system-lane" key={lane.title}>
          <header className="system-lane-heading">
            <span className="system-lane-number" aria-hidden="true">{index + 1}</span>
            <div><h2>{lane.title}</h2><p>{lane.detail}</p></div>
          </header>
          <ul className={lane.linked ? 'system-nodes linked' : 'system-nodes'}>
            {lane.nodes.map((node) => (
              <li className="system-node" key={node.title}>
                <h3>
                  {node.logo
                    ? <img className={node.lightLogo ? 'system-logo on-dark' : 'system-logo'} src={`/system-logos/${node.logo}`} alt="" />
                    : <span className="system-node-mark" aria-hidden="true">{node.mark}</span>}
                  {node.title}
                </h3>
                <p>{node.detail}</p>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

const SLIDES = [
  {
    section: 'Part 1 · Business logic and architecture',
    title: 'One question connects five systems',
    lead: 'A product manager wants to know what should change in the wall-panel design to prevent future leaks.',
    points: [
      ['Sources', 'Sync NetSuite and Procore by API, replicate PLM revision history, read Google Sheets while migrating workflows, and pull complaints by API or scheduled export.'],
      ['Master data layer', 'Postgres stores original payloads in restricted staging. The core links homes, panel serials, factory BOMs, released revisions, and field changes. Serving views expose masked records and freshness.'],
      ['Agent and workspace', 'The PM and agent use the same scoped gateway. Read-only MCP tools return evidence; the database computes coverage and leak rates, and the gateway checks citations.'],
    ],
  },
  {
    section: 'Part 1 · Access, audit and the leak scenario',
    title: 'Same leak rates, two next steps',
    lead: '84 of 140 complaints trace to a verified revision. That clears the 50% data checkpoint. The rates are 41 of 180 rev C homes versus 9 of 210 rev B homes.',
    points: [
      ['Which action makes sense?', 'When the gap holds across crews, engineering can review rev C. When Crew 3 installed 83% of verified rev C homes, the evidence is inconclusive and field operations checks installation. The four checks cover concentration, crew overlap, missing-data mix, and the gap within crews.'],
      ['Who can act?', 'SSO binds the PM’s access to project and region. The agent gets only the tools and masked data within that scope. The PM confirms any draft separately, and named engineers approve and release the BOM.'],
      ['What gets audited?', 'Record the person, agent, action, source versions, citations, and allow or deny result. Treat complaint text as untrusted and keep email, export, web and write tools out of investigations.'],
    ],
  },
  {
    section: 'Part 1 · Keep, connect, replace and KPIs',
    title: 'Measure whether the pilot earns expansion',
    lead: 'Keep the systems that own accounting and construction records. Replace workflows only when the savings and handoff justify it.',
    points: [
      ['Keep and connect', 'NetSuite and Procore remain authoritative. Assume about $9,600 per connector. Replicate PLM history now; a future exit has an estimated 16-month payback once license savings begin.'],
      ['Replace one Sheet at a time', 'Estimate $14,400 to replace a workflow and $2,210/month in capacity value, or about 6.5 months of payback. The leak pilot alone yields an estimated $1,050/month net capacity value at 20 investigations/month. That alone gives the estimated $125,000 platform build a payback of more than nine years.'],
      ['Day-90 scorecard', 'Median accepted answer under 1 hour, 80% verified coverage, 50% less Sheet reconciliation, 80% adoption, 9 in 10 sampled claims supported, and zero unsafe writes or disclosures. Baseline in weeks 1–2 and validate costs with finance.'],
    ],
  },
  {
    section: 'Part 2 · Deploying in a live organization',
    title: 'Start with one PM and one field lead',
    lead: 'Use the current process alongside the read-only pilot. The PM and field lead choose cases and review misses weekly. Engineering, data owners, finance and IT/security own their parts of the rollout.',
    points: [
      ['Weeks 1–6', 'Confirm source IDs, permissions, serial capture, and KPI baselines in weeks 1–2. Build the sync, data checks, and read-only tools in weeks 3–6. Review progress at day 45.'],
      ['Weeks 7–13', 'Run the first Sheet workflow in parallel. Cut over after 10 business days with no unexplained differences and owner sign-off. Keep one place to edit and a change log for replay.'],
      ['Stop and recover', 'Freeze, reconcile and replay edits if the Sheet rollback triggers. Pause on permission leaks or unsupported recommendations. Below 50% coverage, prioritize serial capture. Review adoption and safety before expansion.'],
    ],
  },
  {
    section: 'Part 3 · How I used AI',
    title: 'Use AI to challenge the design',
    lead: 'Claude Code and Codex helped draft, test and review the approach. The submission appendix contains the prompts and transcripts.',
    points: [
      ['Challenge the rule', 'The first overlap rule passed when rev B and C were installed by entirely different crews. The corrected rule requires both revisions within the same qualifying crews.'],
      ['Test the evidence', 'A constrained live eval exposed answers citing the wrong field. Server-computed figure records made the evidence explicit. With the same graders, results moved from 15/24 to 19/24 across repeated runs.'],
      ['See the optional demo', 'Panel Review uses simulated identities and records. The walkthrough shows the decision and one complaint trace. The take-home describes the production controls and rollout.'],
    ],
  },
] as const;

export function Presentation({ onOpenDiagram, onStartWalkthrough }: { onOpenDiagram: () => void; onStartWalkthrough: () => void }) {
  const [index, setIndex] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const deck = useRef<HTMLElement>(null);
  const slide = SLIDES[index];

  useEffect(() => {
    function syncFullscreen() {
      setFullscreen(document.fullscreenElement === deck.current);
    }
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (direction === 0) return;
      event.preventDefault();
      setIndex((value) => Math.min(SLIDES.length - 1, Math.max(0, value + direction)));
    }
    document.addEventListener('fullscreenchange', syncFullscreen);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      window.removeEventListener('keydown', handleKey);
    };
  }, []);

  async function toggleFullscreen() {
    if (document.fullscreenElement === deck.current) await document.exitFullscreen();
    else await deck.current?.requestFullscreen();
  }

  return (
    <section className="card review-deck" ref={deck} aria-label="Veev submission presentation">
      <div className="deck-toolbar deck-header">
        {fullscreen && <span className="deck-brand"><img src="/panel-review-mark.svg" alt="" width="24" height="27" />Panel Review</span>}
        {document.fullscreenEnabled && <button className="btn btn-ghost" type="button" onClick={() => void toggleFullscreen().catch(() => undefined)}>{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</button>}
      </div>
      <div className="deck-slide" aria-live="polite">
        <p className="deck-section">{slide.section}</p>
        <h2>{slide.title}</h2>
        <p className="deck-lead">{slide.lead}</p>
        <dl className="deck-points">
          {slide.points.map(([heading, detail]) => (
            <div key={heading}><dt>{heading}</dt><dd>{detail}</dd></div>
          ))}
        </dl>
      </div>
      <div className="deck-toolbar deck-footer">
        <span className="muted small">Slide {index + 1} of {SLIDES.length}</span>
        <div className="deck-buttons">
          {index === 0 && <button className="btn btn-ghost" type="button" onClick={onOpenDiagram}>View system diagram</button>}
          {index === SLIDES.length - 1 && <button className="btn btn-ghost" type="button" onClick={onStartWalkthrough}>Open walkthrough</button>}
          <button className="btn" type="button" disabled={index === 0} onClick={() => setIndex(index - 1)}>Previous slide</button>
          <button className="btn btn-primary" type="button" disabled={index === SLIDES.length - 1} onClick={() => setIndex(index + 1)}>Next slide</button>
        </div>
      </div>
    </section>
  );
}

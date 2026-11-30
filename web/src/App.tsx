import { useEffect, useState } from 'react';
import { errorMessage, getApi } from './api/client';
import type { AskCitationTarget, ScenarioId, SessionMode } from './api/types';
import { useAsync } from './useAsync';
import Header from './components/Header';
import PageShell, { type Page as Tab } from './components/PageShell';
import { SystemDiagram, Presentation } from './components/ReviewResources';
import InvestigationView, { type EvidenceSection } from './components/InvestigationView';
import ComplaintsExplorer from './components/ComplaintsExplorer';
import AnalyticsView from './components/AnalyticsView';
import ActivityView from './components/ActivityView';
import AskPanel, { type AskEntry } from './components/AskPanel';
import EvidenceDrawer from './components/EvidenceDrawer';
import SourcesView from './components/SourcesView';

const STARTUP_MIN_MS = 700;

const WALKTHROUGH = [
  { title: 'Find the leak pattern', scenario: 'balanced-crews', instructions: 'Compare the two leak rates in What we found. With the gap visible across crews, the PM can ask engineering to review rev C.' },
  { title: 'See why the recommendation changes', scenario: 'one-crew-dominates', instructions: 'The overall rates are the same. One crew accounts for most of the verified rev C homes, so the PM should ask field operations to check installation.' },
  { title: 'Follow the evidence', scenario: 'one-crew-dominates', instructions: 'Open the complaint trace to follow an example from the installed panel through the factory build, released revision, and drawing.' },
  { title: 'Review the proposed action', scenario: 'one-crew-dominates', instructions: 'Select Preview installation check, then Open preview. Read what the PM would ask field operations to check. Close the preview to keep exploring.' },
] as const;

const TABS: { id: Tab; label: string; intro: string }[] = [
  { id: 'investigation', label: 'Investigation', intro: 'Review the wall-panel leak findings and choose a next step.' },
  { id: 'ask', label: 'Ask AI', intro: 'Ask a question about the selected investigation.' },
  { id: 'analytics', label: 'Analytics', intro: 'Evidence quality, why the same rates lead to different decisions, and what a pilot would measure.' },
  { id: 'complaints', label: 'Complaints', intro: 'Trace each complaint back to its installed panel and revision.' },
  { id: 'sources', label: 'Sources', intro: 'Where the data comes from, when it was last synced, and what failed.' },
  { id: 'activity', label: 'Activity', intro: 'Track review decisions and the requests you create.' },
  { id: 'architecture', label: 'System diagram', intro: 'Follow source records through the proposed data platform, from a leak report to a human decision.' },
  { id: 'presentation', label: 'Presentation', intro: 'Review the proposed architecture, rollout, and AI evaluation.' },
  { id: 'demo', label: 'Demo controls', intro: 'Simulate source problems for the demo, then sync to see how the app responds.' },
];

function localGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export default function App() {
  const [starting, setStarting] = useState(true);
  const [startupShown, setStartupShown] = useState(false);
  const [walkStep, setWalkStep] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>('investigation');
  const [scenarioId, setScenarioId] = useState<ScenarioId | null>(null);
  const [resetKey, setResetKey] = useState(0);
  // Bumped after a source sync so every view reloads from the new snapshot.
  const [dataKey, setDataKey] = useState(0);
  const [banner, setBanner] = useState<string | null>(null);
  const [sessionMode, setSessionMode] = useState<SessionMode | null>(null);
  // Ask AI: answers are kept per scenario, so opening a citation and coming back keeps them.
  const [askEntries, setAskEntries] = useState<Partial<Record<ScenarioId, AskEntry[]>>>({});
  const [askEvidenceId, setAskEvidenceId] = useState<string | null>(null);
  const [askReturnEntry, setAskReturnEntry] = useState<number | null>(null);
  const [focus, setFocus] = useState<{ section: EvidenceSection | null; highlight: string; nonce: number } | null>(null);
  const [startRequest, setStartRequest] = useState<{ kind: 'cr' | 'fo'; nonce: number } | null>(null);

  function openAskCitation(target: AskCitationTarget, entryId: number) {
    setAskReturnEntry(entryId);
    if (target.type === 'complaint') {
      setAskEvidenceId(target.id); // opens over the Ask AI page; closing returns to the answer
      return;
    }
    // checks, crews and sources live in the evidence panel; the decision and headline are cards on the page
    const place: { section: EvidenceSection | null; highlight: string } =
      target.type === 'check' ? { section: 'checks', highlight: `check-${target.id}` }
      : target.type === 'crew' ? { section: 'crews', highlight: `crew-table-${target.id}` }
      : target.type === 'source' ? { section: 'coverage', highlight: `source-${target.id}` }
      : target.type === 'decision' ? { section: null, highlight: 'decision' }
      : { section: null, highlight: 'headline' };
    setFocus({ ...place, nonce: Date.now() });
    setTab('investigation');
  }

  function startFromAsk(kind: 'cr' | 'fo') {
    setFocus(null);
    setStartRequest({ kind, nonce: Date.now() });
    setTab('investigation');
  }

  function selectScenario(id: ScenarioId) {
    setScenarioId(id); setSessionMode(null); setFocus(null); setStartRequest(null); setAskEvidenceId(null); setAskReturnEntry(null);
  }

  function goToWalkStep(index: number) {
    setWalkStep(index);
    selectScenario(WALKTHROUGH[index].scenario);
    setTab('investigation');
    window.scrollTo({ top: 0 });
  }

  const scenarios = useAsync(() => getApi().then((a) => a.listScenarios()), [resetKey]);
  useEffect(() => {
    if (!scenarioId && scenarios.data?.length) setScenarioId(scenarios.data[0].id);
  }, [scenarios.data, scenarioId]);

  const investigation = useAsync(
    () => (scenarioId ? getApi().then((a) => a.getInvestigation(scenarioId)) : Promise.resolve(null)),
    [scenarioId, resetKey, dataKey],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setStartupShown(true), STARTUP_MIN_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const startupSettled = Boolean(scenarios.error || scenarios.data?.length === 0 || (
    scenarioId && (investigation.error || investigation.data?.scenarioId === scenarioId)
  ));
  useEffect(() => {
    if (startupShown && startupSettled) setStarting(false);
  }, [startupShown, startupSettled]);

  async function onReset() {
    try {
      const api = await getApi();
      await api.reset();
      setBanner('Demo reset: drafts, field-ops requests, previews and the audit log were cleared.');
      setAskEntries({});
      setResetKey((k) => k + 1);
    } catch (e) {
      setBanner(`Reset failed: ${errorMessage(e)}`);
    }
  }

  if (starting) {
    return (
      <main className="startup" data-testid="workspace-startup">
        <div className="startup-brand" role="status">
          <img src="/panel-review-mark.svg" alt="" width="58" height="66" />
          <span className="startup-title">Panel Review</span>
          <span className="startup-subtitle">Quality workspace</span>
          <span className="startup-track" aria-hidden="true" />
          <span className="sr-only">Loading workspace</span>
        </div>
      </main>
    );
  }

  return (
    <PageShell
      currentPage={tab}
      user={investigation.data?.actor.user ?? 'pm.alex'}
      onStartWalkthrough={() => goToWalkStep(0)}
      onNavigate={(p) => { setWalkStep(null); setFocus(null); if (p === 'ask') setAskReturnEntry(null); setTab(p); window.scrollTo({ top: 0 }); }}
    >
        <Header
          scenarios={scenarios.data ?? []}
          showScenario={tab !== 'architecture' && tab !== 'presentation'}
          scenariosError={scenarios.error}
          selected={scenarioId}
          onSelect={(id) => { setWalkStep(null); selectScenario(id); }}
          actor={investigation.data ? { ...investigation.data.actor, mode: sessionMode ?? investigation.data.actor.mode } : null}
        />
        {banner && (
          <div className="banner" role="status" data-testid="banner">
            <span>{banner}</span>
            <button className="link" onClick={() => setBanner(null)}>Dismiss</button>
          </div>
        )}
        <main className="main" id="main">
          <div className="page-heading">
            <div>
              <h1 className={tab === 'investigation' ? 'page-greeting' : undefined}>
                {tab === 'investigation' ? localGreeting() : TABS.find((t) => t.id === tab)?.label}
              </h1>
              <p>{TABS.find((t) => t.id === tab)?.intro}</p>
            </div>
          </div>
          {!scenarioId && scenarios.data?.length === 0 && <p role="status">No demo scenarios are available.</p>}
          {walkStep !== null && tab === 'investigation' && (
            <section className="walkthrough" aria-label="Guided walkthrough">
              <div aria-live="polite">
                <p className="small muted">Walkthrough · {walkStep + 1} of {WALKTHROUGH.length}</p>
                <h2>{WALKTHROUGH[walkStep].title}</h2>
                <p>{WALKTHROUGH[walkStep].instructions}</p>
              </div>
              <div className="walkthrough-actions">
                {walkStep === 2 && (
                  <button type="button" className="btn btn-ghost" onClick={() => setFocus({ section: 'trace', highlight: '', nonce: Date.now() })}>Open complaint trace</button>
                )}
                {walkStep > 0 && <button type="button" className="btn btn-ghost" onClick={() => goToWalkStep(walkStep - 1)}>Back</button>}
                {walkStep < WALKTHROUGH.length - 1
                  ? <button type="button" className="btn btn-primary" onClick={() => goToWalkStep(walkStep + 1)}>Next step</button>
                  : <button type="button" className="btn btn-primary" onClick={() => setWalkStep(null)}>Finish</button>}
                {walkStep < WALKTHROUGH.length - 1 && <button type="button" className="link" onClick={() => setWalkStep(null)}>Exit walkthrough</button>}
              </div>
            </section>
          )}
          {scenarioId && tab === 'investigation' && (
            <InvestigationView
              key={`${scenarioId}-${resetKey}-${dataKey}`}
              scenarioId={scenarioId}
              state={investigation}
              onSessionChange={setSessionMode}
              focus={focus}
              startRequest={startRequest}
              onBackToAsk={focus && askReturnEntry !== null ? () => { setFocus(null); setTab('ask'); } : undefined}
            />
          )}
          {scenarioId && tab === 'ask' && (
            <>
              <AskPanel
                scenarioId={scenarioId}
                scenarioName={scenarios.data?.find((s) => s.id === scenarioId)?.name ?? scenarioId}
                outcome={investigation.data?.scenarioId === scenarioId ? investigation.data.decision.outcome : null}
                facts={investigation.data?.scenarioId === scenarioId ? investigation.data : null}
                entries={askEntries[scenarioId] ?? []}
                setEntries={(update) => setAskEntries((all) => ({ ...all, [scenarioId]: update(all[scenarioId] ?? []) }))}
                returnToEntry={askReturnEntry}
                onOpenCitation={openAskCitation}
                onStartAction={startFromAsk}
              />
              {askEvidenceId && <EvidenceDrawer scenarioId={scenarioId} complaintId={askEvidenceId} onClose={() => {
                setAskEvidenceId(null);
                // back to the answer the citation came from
                requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-entry-id="${askReturnEntry}"] .msg.agent`)?.focus());
              }} />}
            </>
          )}
          {scenarioId && tab === 'complaints' && (
            <ComplaintsExplorer key={`${scenarioId}-${resetKey}-${dataKey}`} scenarioId={scenarioId} />
          )}
          {scenarioId && tab === 'sources' && (
            <SourcesView key={`${scenarioId}-${resetKey}`} mode="sources" scenarioId={scenarioId} onSynced={() => setDataKey((k) => k + 1)} onOpenDemo={() => setTab('demo')} />
          )}
          {scenarioId && tab === 'demo' && (
            <SourcesView key={`demo-${scenarioId}-${resetKey}`} mode="demo" scenarioId={scenarioId} onSynced={() => setDataKey((k) => k + 1)} onReset={onReset} onOpenSources={() => setTab('sources')} />
          )}
          {scenarioId && tab === 'analytics' && (
            <AnalyticsView
              key={`${resetKey}-${dataKey}`}
              scenarioId={scenarioId}
              scenarios={scenarios.data ?? []}
              onSelectScenario={selectScenario}
              onOpenSources={() => setTab('sources')}
              askLatencies={Object.values(askEntries).flatMap((list) => (list ?? []).flatMap(({ answer }) => answer && !('kind' in answer) && answer.live ? [answer.usage.latencyMs] : []))}
            />
          )}
          {tab === 'activity' && <ActivityView key={resetKey} />}
          {tab === 'architecture' && <SystemDiagram />}
          {tab === 'presentation' && <Presentation onOpenDiagram={() => setTab('architecture')} onStartWalkthrough={() => goToWalkStep(0)} />}
        </main>
        <footer className="footer">
          Panel Review · Requests are saved locally, and only after your confirmation.
        </footer>
    </PageShell>
  );
}

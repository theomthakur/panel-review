import { useEffect, useState } from 'react';
import { errorMessage, getApi } from '../api/client';
import type { DemoCase, EvidenceChain, ScenarioId, SourceSystem, SourcesOverview } from '../api/types';
import { SYSTEM_LABEL } from '../format';
import { useAsync } from '../useAsync';
import EvidenceDrawer from './EvidenceDrawer';
import { TraceResult } from './TraceChain';


function ago(iso: string | null | undefined, now: number): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min ago`;
}
const localTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const utcClock = (iso: string | null | undefined) => (iso ? `${iso.slice(11, 16)} UTC` : '—');

interface Props {
  scenarioId: ScenarioId;
  onSynced: () => void; // tell the app to reload the investigation from the new snapshot
  // 'sources': the source table. 'demo': the demo controls (each still needs Sync now to take effect).
  mode: 'sources' | 'demo';
  onOpenDemo?: () => void;
  onOpenSources?: () => void;
  onReset?: () => void;
}

export default function SourcesView({ scenarioId, onSynced, mode, onOpenDemo, onOpenSources, onReset }: Props) {
  const [data, setData] = useState<SourcesOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [outageSystem, setOutageSystem] = useState<SourceSystem>('procore');
  const [openChain, setOpenChain] = useState<{ scenarioId: ScenarioId; complaintId: string } | null>(null);

  const load = async () => {
    try {
      setData(await (await getApi()).getSources(scenarioId));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  useEffect(() => {
    void load();
  }, [scenarioId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 5000); // keep the "x min ago" ages live
    return () => window.clearInterval(t);
  }, []);

  // The demo complaint's chain as the app currently sees it (from the last synced snapshot).
  const demo = data?.demo?.missingBuild;
  const chain = useAsync<EvidenceChain | null>(
    () => (demo ? getApi().then((a) => a.getEvidence(demo.scenarioId, demo.complaintId)) : Promise.resolve(null)),
    [demo?.complaintId, data?.lastRun?.finishedAt],
  );

  async function act(label: string, fn: () => Promise<SourcesOverview>, after?: (o: SourcesOverview) => void) {
    setBusy(label);
    try {
      const o = await fn();
      setData(o);
      setError(null);
      after?.(o);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const syncNow = () =>
    act('sync', async () => (await getApi()).syncSources(scenarioId), (o) => {
      const failed = o.sources.filter((s) => s.sync && !s.sync.ok);
      setResult(
        failed.length
          ? { ok: false, text: `Sync finished with errors: ${failed.map((f) => f.label).join(', ')} failed. The last good snapshot is still in use for ${failed.length === 1 ? 'it' : 'them'}.` }
          : { ok: true, text: `Sync finished: all ${o.sources.length} sources pulled successfully.` },
      );
      onSynced();
    });

  const outages = data?.demo?.outages ?? [];
  const outageOn = outages.includes(outageSystem);
  const failing = data?.sources.filter((s) => s.sync && !s.sync.ok) ?? [];
  const chainBuild = chain.data?.links.find((l) => l.step === 'panel_to_build_record');

  // The design-trace cases follow the traced complaint in the scenario you have selected.
  const cases = data?.demo?.cases ?? [];
  const traceId = cases[0]?.complaintId ?? null;
  const trace = useAsync<EvidenceChain | null>(
    () => (traceId ? getApi().then((a) => a.getEvidence(scenarioId, traceId)) : Promise.resolve(null)),
    [traceId, scenarioId, data?.lastRun?.finishedAt],
  );
  const caseCard = (c: DemoCase) => (
    <div className="demo-card" data-testid={`demo-case-${c.id}`} key={c.id}>
      <h3>{c.title}</h3>
      <p className="small">{c.description}</p>
      <div className="chain-state">
        <span>At the source:</span>
        <span className={`src-status ${c.active ? 'failed' : 'ok'}`} data-testid={`demo-case-${c.id}-at-source`}>
          {c.active ? `Changed in ${SYSTEM_LABEL[c.system]}` : 'As released'}
        </span>
      </div>
      <div className="row">
        <button className="btn" data-testid={`demo-case-${c.id}-toggle`} disabled={busy !== null}
          onClick={() => void act(c.id, async () => (await getApi()).demoCase(scenarioId, c.id, !c.active))}>
          {c.active ? 'Undo at the source' : c.id === 'revision-conflict' ? 'Change the NetSuite record' : 'Remove the PDM link'}
        </button>
        <button className="btn btn-ghost" data-testid={`demo-case-${c.id}-open`} onClick={() => setOpenChain({ scenarioId, complaintId: c.complaintId })}>
          Open evidence chain
        </button>
      </div>
    </div>
  );

  const demoControls = data?.demo && demo ? (
        <section className="card" data-testid="sources-demo">
          <div className="card-head">
            <h2>Simulate a source problem</h2>
            <span className="muted small">1. Change a mock source below. 2. Press <strong>Sync now</strong>. 3. Open Investigation or Ask AI to see the effect.</span>
          </div>
          <div className="demo-grid">
            {cases.length > 0 && (
              <div className="demo-trace" data-testid="demo-trace">
                <div className="demo-trace-head">
                  <h3>Design trace for <span className="mono">{traceId}</span></h3>
                  <p className="small muted">Procore → NetSuite → Arena PLM → SolidWorks PDM. These two cases change sample records in both scenarios; press <strong>Sync now</strong> to see them.</p>
                </div>
                <div data-testid="demo-trace-in-app">
                  <span className="k">In the app now</span>
                  {trace.data ? <TraceResult chain={trace.data} /> : <span className="muted small"> …</span>}
                </div>
                <div className="demo-grid">{cases.map(caseCard)}</div>
              </div>
            )}

            <div className="demo-card" data-testid="demo-missing-build">
              <h3>Missing NetSuite build record</h3>
              <p className="small">
                Complaint <span className="mono">{demo.complaintId}</span> → panel <span className="mono">{demo.serial}</span> → NetSuite build{' '}
                <span className="mono">{demo.buildId}</span> (scenario: Crews balanced).
              </p>
              <div className="chain-state">
                <span>At the source:</span>
                <span className={`src-status ${demo.removed ? 'failed' : 'ok'}`} data-testid="demo-build-at-source">
                  {demo.removed ? 'Record missing' : 'Record present'}
                </span>
                <span>In the app:</span>
                <span className={`src-status ${chain.data?.grade === 'verified' ? 'ok' : 'failed'}`} data-testid="demo-build-in-app">
                  {chain.data ? `${chain.data.grade}${chainBuild ? ` · build link ${chainBuild.status}` : ''}` : '…'}
                </span>
              </div>
              <div className="row">
                <button
                  className="btn"
                  data-testid="demo-build-toggle"
                  disabled={busy !== null}
                  onClick={() => void act('build', async () => (await getApi()).demoMissingBuild(scenarioId, !demo.removed))}
                >
                  {demo.removed ? `Restore ${demo.buildId} at NetSuite` : `Remove ${demo.buildId} from NetSuite`}
                </button>
                <button className="btn btn-ghost" data-testid="demo-open-chain" onClick={() => setOpenChain({ scenarioId: demo.scenarioId, complaintId: demo.complaintId })}>
                  Open evidence chain
                </button>
              </div>
            </div>

            <div className="demo-card" data-testid="demo-outage">
              <h3>Source outage</h3>
              <p className="small">Make one source's API return 503. On the next sync the app keeps that source's last good snapshot and shows its age and the error.</p>
              <div className="row">
                <label className="small">
                  Source{' '}
                  <select data-testid="demo-outage-system" value={outageSystem} onChange={(e) => setOutageSystem(e.target.value as SourceSystem)}>
                    {(Object.keys(SYSTEM_LABEL) as SourceSystem[]).map((s) => (
                      <option key={s} value={s}>{SYSTEM_LABEL[s]}</option>
                    ))}
                  </select>
                </label>
                <button
                  className="btn"
                  data-testid="demo-outage-toggle"
                  disabled={busy !== null}
                  onClick={() => void act('outage', async () => (await getApi()).demoOutage(scenarioId, outageSystem, !outageOn))}
                >
                  {outageOn ? 'End outage' : 'Start outage'}
                </button>
              </div>
              <p className="small" data-testid="demo-outages">
                Current outages: {outages.length ? outages.map((o) => SYSTEM_LABEL[o]).join(', ') : 'none'}
              </p>
            </div>
          </div>
        </section>
  ) : null;

  return (
    <div className="stack" data-testid="sources-view" data-mode={mode}>
      {mode === 'demo' && demoControls}
      <section className="card">
        <div className="sources-head">
          <div>
            <h2>{mode === 'demo' ? 'Sync the mock sources' : 'Source systems'}</h2>
            <p className="muted small" data-testid="sources-transport">
              {data
                ? data.transport === 'http'
                  ? <>Pulled over HTTP from <span className="mono">{data.baseUrl}</span> into raw staging, then joined into the redacted view the dashboard and Ask AI read.</>
                  : 'Pulled in-process (test mode) into raw staging.'
                : 'Loading…'}
              {data?.lastRun && <> Last sync run: {localTime(data.lastRun.finishedAt)} ({ago(data.lastRun.finishedAt, now)}).</>}
            </p>
          </div>
          <button className="btn btn-primary" data-testid="sync-now" onClick={() => void syncNow()} disabled={busy !== null}>
            {busy === 'sync' ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
        {result && (
          <p className={`sync-result ${result.ok ? 'ok' : 'failed'}`} role="status" data-testid="sync-result">
            {result.text}
          </p>
        )}
        {error && <p className="error-text" role="alert" data-testid="sources-error">{error}</p>}
        {failing.length > 0 && (
          <p className="sync-result failed" data-testid="snapshot-warning">
            <strong>Using last good snapshot for {failing.map((f) => f.label).join(', ')}.</strong>{' '}
            {failing.map((f) => `${f.label}: snapshot from ${localTime(f.sync!.lastSuccessAt)} (${ago(f.sync!.lastSuccessAt, now)}).`).join(' ')}
          </p>
        )}

        <table className="table sources-table" data-testid="sources-table">
          <thead>
            <tr>
              <th>Source</th>
              <th>Status</th>
              <th>Last successful sync</th>
              <th>Last attempt</th>
              <th>Records</th>
              <th>Data as of</th>
              <th>Error</th>
            </tr>
          </thead>
          <tbody>
            {data?.sources.map((s) => {
              const st = s.sync;
              const state = !st ? 'stale' : !st.ok ? 'failed' : s.stale ? 'stale' : 'ok';
              return (
                <tr key={s.sourceSystem} data-testid={`source-row-${s.sourceSystem}`} data-state={state}>
                  <td>
                    <strong>{SYSTEM_LABEL[s.sourceSystem]}</strong>
                    <div className="endpoint mono">{s.endpoint}</div>
                  </td>
                  <td>
                    <span className={`src-status ${state}`} data-testid={`source-status-${s.sourceSystem}`}>
                      {state === 'ok' ? '● Synced' : state === 'failed' ? '▲ Sync failed' : st ? '◷ Data stale' : '◷ Not synced'}
                    </span>
                  </td>
                  <td data-testid={`source-last-success-${s.sourceSystem}`}>
                    {localTime(st?.lastSuccessAt)}
                    <div className={st && !st.ok ? 'src-snapshot' : 'muted small'} data-testid={`source-age-${s.sourceSystem}`}>
                      {st?.lastSuccessAt ? `${st.ok ? '' : 'snapshot '}${ago(st.lastSuccessAt, now)}` : 'no snapshot yet'}
                    </div>
                  </td>
                  <td className="muted small">{localTime(st?.lastAttemptAt)}</td>
                  <td className="mono" data-testid={`source-count-${s.sourceSystem}`}>{st?.recordCount ?? '—'}</td>
                  <td className="small">
                    {utcClock(s.lastSyncedAt)}
                    {s.stale && st?.ok && <div className="src-snapshot">behind its {s.freshnessTargetMinutes}-min target</div>}
                  </td>
                  <td>{st?.error ? <span className="src-error" data-testid={`source-error-${s.sourceSystem}`}>{st.error}</span> : <span className="muted small">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {mode === 'sources' && (
        <p className="muted small">Want to show an outage or a missing record? <button className="link" data-testid="open-demo-controls" onClick={onOpenDemo}>Open Demo controls →</button></p>
      )}
      {mode === 'demo' && (
        <section className="card" data-testid="demo-reset">
          <div className="card-head"><h2>Reset the demo</h2></div>
          <p className="small">Clears saved drafts, field-ops requests, previews and the audit log. Source changes above are separate: undo them and sync.</p>
          <div className="row-actions">
            <button className="btn" data-testid="reset-demo" onClick={onReset}>Reset demo</button>
            <button className="link" onClick={onOpenSources}>Open Sources →</button>
          </div>
        </section>
      )}
      {openChain && <EvidenceDrawer scenarioId={openChain.scenarioId} complaintId={openChain.complaintId} onClose={() => setOpenChain(null)} />}
    </div>
  );
}

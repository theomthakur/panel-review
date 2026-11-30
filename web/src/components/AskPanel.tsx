import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { errorMessage, getApi } from '../api/client';
import type { AskAnswer, AskCitation, AskCitationTarget, AskDisplay, AskReply, AskTurn, Investigation, Outcome, ScenarioId } from '../api/types';
import { useAsync } from '../useAsync';
import Modal from './Modal';

const FOLLOW_UPS = ['Which crew is that, and what is its rev C result?', 'What evidence is missing?', 'What should I do next?'];
const MAX_HISTORY = 6;

const TOOL_LABEL: Record<string, string> = {
  get_decision_checks: 'Decision checks',
  get_crew_breakdown: 'Crew breakdown',
  search_complaints: 'Complaint search',
  get_complaint_evidence: 'Complaint evidence',
};

export type AskEntry = { id: number; question: string; answer?: AskReply; error?: string };

interface Props {
  scenarioId: ScenarioId;
  scenarioName: string;
  outcome: Outcome | null; // picks the starter questions that fit this scenario
  // The scenario's current server numbers, shown as Counts in the evidence panel when the
  // answer was built on the same evidence version.
  facts: Pick<Investigation, 'evidenceVersion' | 'coverage' | 'headline' | 'traceComplaintId'> | null;
  // Owned by App so each scenario keeps its own conversation, and it survives opening a citation elsewhere.
  entries: AskEntry[];
  setEntries: (update: (prev: AskEntry[]) => AskEntry[]) => void;
  // The answer a citation was opened from; the chat scrolls back to it on return.
  returnToEntry: number | null;
  onOpenCitation: (target: AskCitationTarget, entryId: number) => void;
  onStartAction: (kind: 'cr' | 'fo') => void;
}

// Split on anything in [[...]]; only well-formed key|field markers can resolve to a citation.
const MARKER = /(\[\[[^\]]{1,2000}\]\])/g;
const MARKER_ONE = /^\[\[([^\]]+)\]\]$/;
const VALID = /^[a-z]+:[A-Za-z0-9._-]+(?:\|[A-Za-z0-9_.]+)?$/;

/** Reference numbers in order of first appearance; the evidence panel uses the same numbers. */
function numberCitations(a: AskAnswer): Map<string, number> {
  const byMarker = new Map(a.citations.map((c) => [c.marker, c]));
  const n = new Map<string, number>();
  for (const m of a.answer.matchAll(MARKER)) {
    const inner = m[1].slice(2, -2);
    if (byMarker.has(inner) && !n.has(inner)) n.set(inner, n.size + 1);
  }
  return n;
}

function prose(text: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((t, j) =>
    /^\*\*[^*\n]+\*\*$/.test(t) ? <strong key={j}>{t.slice(2, -2)}</strong> : <Fragment key={j}>{t}</Fragment>,
  );
}

/** The reply as plain paragraphs. Every cited record, including server comparisons and figures,
 *  becomes a small reference number; the full records are in the evidence panel. */
function Reply({ a, nums, onRef }: { a: AskAnswer; nums: Map<string, number>; onRef: (c: AskCitation, el: HTMLElement) => void }) {
  const byMarker = new Map(a.citations.map((c) => [c.marker, c]));
  const paragraphs = a.answer.split(/\n+/).map((p) => p.replace(/^\s*[-*•]\s+/, '• ').trim()).filter(Boolean);
  return (
    <div className="reply-text" data-testid="ask-answer-text">
      {paragraphs.map((p, pi) => (
        <p key={pi}>
          {p.split(MARKER).map((part, i) => {
            const m = part.match(MARKER_ONE);
            if (!m) return <Fragment key={i}>{prose(part)}</Fragment>;
            const c = byMarker.get(m[1]);
            if (!c) {
              const key = m[1].split('|')[0].slice(0, 60);
              const valid = VALID.test(m[1]);
              return (
                <span key={i} className="ref unresolved" data-testid={`ask-unresolved-${key}`} title={valid ? `${key}: no tool retrieved this record` : 'Not a valid record citation'}>
                  [{valid ? 'not retrieved' : 'invalid citation'}]
                </span>
              );
            }
            const n = nums.get(c.marker);
            return (
              <Fragment key={i}>
                <button type="button" className={`ref support-${c.support.status}`} data-testid={`ask-cite-${c.marker}`} data-key={c.key}
                  aria-label={`Source ${n}: ${c.label}. Show the evidence.`} title={c.label} onClick={(e) => onRef(c, e.currentTarget)}>
                  {n}
                </button>
              </Fragment>
            );
          })}
        </p>
      ))}
    </div>
  );
}

/** A server-built comparison or figure. The numbers come from the server's record, never from the model's text. */
function EvidenceCard({ c, d, n, onOpen }: { c: AskCitation; d: AskDisplay; n?: number; onOpen: () => void }) {
  return (
    <button type="button" className={`evidence-card ${d.kind}`} data-testid={`ask-evidence-${c.key}`} onClick={onOpen} title="Show the record, its version and sources">
      <span className="ev-title">{n ? <span className="ref static">{n}</span> : null} {d.title}</span>
      {d.kind === 'comparison' ? (
        <span className="ev-rows">
          {d.rows.map((r) => (
            <span key={r.label} className="ev-row" data-testid={`ask-evidence-row-${r.label.replace(/\s+/g, '-').toLowerCase()}`}>
              <strong>{r.label}</strong> <span className="mono">{r.numerator} of {r.denominator}</span> homes <span className="ev-rate mono">{r.rate}</span>
            </span>
          ))}
          {d.gapPoints !== null && (
            <span className="ev-meta">
              Gap <span className="mono">{d.gapPoints.toFixed(1)}</span> pts{d.requiredGapPoints !== null ? <> · <span className="mono">{d.requiredGapPoints.toFixed(2)}</span> needed within a crew</> : null}
            </span>
          )}
        </span>
      ) : (
        <span className="ev-rows">
          <span className="ev-row" data-testid="ask-evidence-figure">
            <span className="ev-rate mono">{d.value}</span> <span className="mono">{d.numerator} of {d.denominator}</span> {d.unit}
            {d.limit ? <span className="ev-meta"> · {d.limit}</span> : null}
          </span>
        </span>
      )}
      <span className="ev-sources">Sources: {d.sources.join(' ')}</span>
    </button>
  );
}

/** One record behind a citation, with the supporting field highlighted. */
function RecordDetail({ c, n, onBack, onOpenInContext, onClose }: { c: AskCitation; n?: number; onBack: () => void; onOpenInContext: (t: AskCitationTarget) => void; onClose: () => void }) {
  const r = c.record;
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => backRef.current?.focus(), [c.marker]);
  return (
    <div className="stack-sm" data-testid="citation-inspector">
      <button ref={backRef} type="button" className="link" data-testid="citation-all" onClick={onBack}>← All evidence for this answer</button>
      <h4 className="record-title">{n ? <span className="ref static">{n}</span> : null} {r.title}</h4>
      <dl className="kv">
        <dt>Record</dt><dd className="mono" data-testid="citation-record-id">{r.recordId}</dd>
        <dt>Source</dt><dd>{r.source}</dd>
        <dt>Version</dt><dd className="mono" data-testid="citation-version">{r.version ?? 'not available'}</dd>
        <dt>Timestamp</dt><dd className="mono" data-testid="citation-timestamp">{r.timestamp ?? 'not available'}</dd>
        {r.url && (<><dt>Source link</dt><dd><a className="mono small" href={r.url} target="_blank" rel="noreferrer">{r.url}</a> <span className="muted small">(synthetic)</span></dd></>)}
      </dl>
      <div className={`citation-support ${c.support.status}`} data-testid="citation-support" data-status={c.support.status}>
        {c.support.status === 'matched' ? (
          <>
            <span className="k">Supporting field: {c.support.field}</span>
            <blockquote data-testid="citation-excerpt">{c.support.excerpt}</blockquote>
          </>
        ) : c.support.status === 'field_not_found' ? (
          <p>The answer named field "{c.support.field}", but this record has no such field. Treat the claim as unsupported.</p>
        ) : (
          <p>The answer cited this record without naming a supporting field. Check the fields below yourself.</p>
        )}
      </div>
      <table className="table citation-fields">
        <thead><tr><th>Field</th><th>Value (as retrieved for this answer)</th></tr></thead>
        <tbody>
          {r.fields.map((f) => (
            <tr key={f.name} data-testid={`citation-field-${f.name}`} data-supporting={f.name === c.support.field ? 'true' : undefined} className={f.name === c.support.field ? 'supporting' : ''}>
              <td className="mono">{f.name}</td><td>{f.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row-actions">
        <button className="btn" data-testid="citation-open-context" onClick={() => onOpenInContext(c.target)}>
          {{ complaint: 'Open the full evidence chain', check: 'Show this check in Investigation', crew: 'Show this crew in Investigation', source: 'Show this source in Investigation', decision: 'Show the decision in Investigation', headline: 'Show the rates in Investigation' }[c.target.type]}
        </button>
        <button className="btn btn-ghost" data-testid="citation-back" onClick={onClose}>Back to the conversation</button>
      </div>
    </div>
  );
}

/** Side panel: everything behind one reply. Closing it returns to the conversation. */
function EvidencePanel({ a, facts, selected, onSelect, onClose, onOpenInContext }: {
  a: AskAnswer;
  facts: Props['facts'];
  selected: AskCitation | null;
  onSelect: (c: AskCitation | null) => void;
  onClose: () => void;
  onOpenInContext: (t: AskCitationTarget) => void;
}) {
  const nums = numberCitations(a);
  const ordered = [...a.citations].sort((x, y) => (nums.get(x.marker) ?? 99) - (nums.get(y.marker) ?? 99));
  const figures = ordered.filter((c) => c.display);
  const records = ordered.filter((c) => !c.display);
  const sources = new Map<string, string | null>();
  for (const c of a.citations) {
    const prev = sources.get(c.record.source);
    if (prev === undefined || (c.record.timestamp && (!prev || c.record.timestamp > prev))) sources.set(c.record.source, c.record.timestamp);
  }
  return (
    <Modal title="Evidence for this answer" variant="drawer" testId="ask-evidence-panel" onClose={onClose}>
      {selected ? (
        <RecordDetail c={selected} n={nums.get(selected.marker)} onBack={() => onSelect(null)} onOpenInContext={onOpenInContext} onClose={onClose} />
      ) : (
        <div className="stack-sm evidence-list">
          <p className="muted small">Q: {a.question}</p>
          <section aria-labelledby="ev-counts" data-testid="ask-counts">
            <h4 id="ev-counts" className="sub">Counts</h4>
            {facts && facts.evidenceVersion === a.evidenceVersion ? (
              <dl className="kv counts">
                <dt>Complaints</dt>
                <dd data-testid="ask-count-complaints">{facts.coverage.totalComplaints} after removing duplicates: {facts.coverage.byGrade.verified} traced to the installed revision, {facts.coverage.byGrade.inferred} inferred, {facts.coverage.byGrade.modified} changed in the field, {facts.coverage.byGrade.unknown} unknown{facts.coverage.byGrade.conflicting ? `, ${facts.coverage.byGrade.conflicting} conflicting` : ''}</dd>
                <dt>Rev C homes</dt><dd>{facts.headline.revC.leakHomes} of {facts.headline.revC.verifiedHomes} verified homes had a leak</dd>
                <dt>Rev B homes</dt><dd>{facts.headline.revB.leakHomes} of {facts.headline.revB.verifiedHomes} verified homes had a leak</dd>
              </dl>
            ) : (
              <p className="muted small">The data has changed since this answer (evidence {a.evidenceVersion}). Ask again for current counts.</p>
            )}
            {figures.length > 0 && <div className="stack-sm">{figures.map((c) => <EvidenceCard key={c.marker} c={c} d={c.display!} n={nums.get(c.marker)} onOpen={() => onSelect(c)} />)}</div>}
          </section>
          {records.length > 0 && (
            <section aria-labelledby="ev-records">
              <h4 id="ev-records" className="sub">Supporting records</h4>
              <ol className="record-list">
                {records.map((c) => (
                  <li key={c.marker}>
                    <button type="button" className="record-row" data-testid={`ask-record-${c.marker}`} onClick={() => onSelect(c)}>
                      <span className="ref static">{nums.get(c.marker)}</span>
                      <span className="rr-main"><strong>{c.label}</strong>
                        {c.support.excerpt ? <span className="rr-excerpt">{c.support.excerpt}</span> : null}</span>
                      <span className="rr-source muted small">{c.record.source}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}
          {a.omitted.length > 0 && (
            <section className="ask-omitted" data-testid="ask-omitted" aria-labelledby="ev-omitted">
              <h4 id="ev-omitted" className="sub">Left out of the reply</h4>
              <p className="muted small">These sentences used numbers the server couldn't find in a record cited next to them, so they aren't shown in the reply.</p>
              <ul>{a.omitted.map((o, i) => <li key={i}>"{o.sentence}" <span className="muted small">(couldn't verify {o.numbers.join(', ')})</span></li>)}</ul>
            </section>
          )}
          {a.evidenceGaps.length > 0 && (
            <section className="ask-gaps" data-testid="ask-gaps" aria-labelledby="ev-gaps">
              <h4 id="ev-gaps" className="sub">What this evidence doesn't cover</h4>
              <ul>{a.evidenceGaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
            </section>
          )}
          <section aria-labelledby="ev-sources" data-testid="ask-sources">
            <h4 id="ev-sources" className="sub">Sources</h4>
            <ul className="source-list">
              {[...sources].map(([src, ts]) => <li key={src}><span>{src}</span> <span className="muted small mono">{ts ? `as of ${ts.slice(0, 16).replace('T', ' ')} UTC` : ''}</span></li>)}
            </ul>
          </section>
          <p>
            <span className={`status-chip ${a.citationCheck.status === 'passed' ? 'pass' : 'fail'}`} data-testid="ask-citation-check">
              {a.citationCheck.status === 'passed'
                ? `All ${a.citationCheck.checked} references checked against records read for this answer`
                : a.citationCheck.unresolved.length
                  ? `Citation check failed: ${a.citationCheck.unresolved.join(', ')} not returned by any tool`
                  : 'Citation check failed: the answer cites no records'}
            </span>
          </p>
          <details className="ask-tools" data-testid="ask-tools">
            <summary>How this answer was produced · {a.toolCalls.length} read-only tool{a.toolCalls.length === 1 ? '' : 's'}</summary>
            <ol>
              {a.toolCalls.map((t, i) => (
                <li key={i} data-testid={`ask-tool-${t.name}`} data-status={t.status}>
                  <strong>{TOOL_LABEL[t.name] ?? t.name}</strong> <code className="small">{t.name}({Object.keys(t.input).length ? JSON.stringify(t.input) : ''})</code>
                  <span className="muted small"> · {t.summary}</span>
                </li>
              ))}
            </ol>
            <p className="muted small">
              <span data-testid="ask-evidence-version">Evidence {a.evidenceVersion}</span> ·{' '}
              <span data-testid="ask-answer-model">{a.live ? `Answered by ${a.model}` : `Answered by ${a.model} (scripted test model, not live)`}</span> ·{' '}
              {(a.usage.latencyMs / 1000).toFixed(1)} s{a.usage.costUsd !== null ? ` · $${a.usage.costUsd.toFixed(4)}` : ''}
            </p>
          </details>
        </div>
      )}
    </Modal>
  );
}

export default function AskPanel({ scenarioId, scenarioName, outcome, facts, entries, setEntries, returnToEntry, onOpenCitation, onStartAction }: Props) {
  const status = useAsync(() => getApi().then((a) => a.askStatus()), []);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<{ entryId: number; selected: AskCitation | null; trigger: HTMLElement } | null>(null);
  const threadEnd = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const scrollTarget = useRef<number | 'end' | null>(returnToEntry ?? 'end');
  const refocus = useRef(false);
  const s = status.data;
  const ready = !!s?.available;
  const canType = !!s;
  useEffect(() => {
    if (!busy && refocus.current) { refocus.current = false; input.current?.focus({ preventScroll: true }); }
  }, [busy]);
  const lastAnswered = [...entries].reverse().find((e) => e.answer);
  const panelEntry = panel ? entries.find((e) => e.id === panel.entryId) : undefined;
  const panelAnswer = panelEntry?.answer && !('kind' in panelEntry.answer) ? panelEntry.answer : null;

  // Coming back from a citation: return to the same answer. Otherwise follow the newest message.
  useLayoutEffect(() => {
    const t = scrollTarget.current;
    scrollTarget.current = null;
    if (t === null) return;
    if (t === 'end') { threadEnd.current?.scrollIntoView({ block: 'end' }); return; }
    const el = document.querySelector<HTMLElement>(`[data-entry-id="${t}"] .msg.agent`);
    if (el) { el.scrollIntoView({ block: 'start' }); el.focus({ preventScroll: true }); }
  }, [entries.length, scenarioId]);

  async function ask(q: string) {
    const text = q.trim();
    if (!text || busy) return;
    const id = Date.now();
    const history: AskTurn[] = entries
      .filter((e) => e.answer && !('kind' in e.answer))
      .slice(-MAX_HISTORY)
      .map((e) => ({ question: e.question, answer: e.answer!.renderedAnswer.slice(0, 4000) }));
    scrollTarget.current = 'end';
    setEntries((e) => [...e, { id, question: text }]);
    setQuestion('');
    setBusy(true);
    try {
      const answer = await (await getApi()).ask(scenarioId, text, history);
      setEntries((e) => e.map((x) => (x.id === id ? { ...x, answer } : x)));
    } catch (err) {
      setEntries((e) => e.map((x) => (x.id === id ? { ...x, error: errorMessage(err) } : x)));
    } finally {
      setBusy(false);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-entry-id="${id}"] .msg.agent`)?.scrollIntoView({ block: 'nearest' }));
      refocus.current = true; // the composer is re-enabled on the next render; focus it then
    }
  }

  function closePanel() {
    const t = panel?.trigger;
    setPanel(null);
    requestAnimationFrame(() => t?.focus());
  }

  const starters = [
    'Tell me about the complaints',
    outcome === 'inconclusive' ? 'Why is this inconclusive?' : 'Why are we sending rev C to engineering?',
    'What should I do next?',
    facts ? `Trace ${facts.traceComplaintId} back to its drawing` : null,
  ].filter((q): q is string => !!q);
  const hasEvidenceReply = entries.some((entry) => entry.answer && !('kind' in entry.answer));
  const suggestions = hasEvidenceReply ? FOLLOW_UPS : starters;

  return (
    <section className="card chat" data-testid="ask-panel" aria-label={`Ask AI conversation, ${scenarioName}`}>
      <div className="chat-head">
        <span className="chat-title">
          Conversation <span className="muted" data-testid="ask-scenario" data-scenario={scenarioId}>· {scenarioName}</span>
        </span>
        <span className={`pill ${ready ? (s!.live ? 'pill-ok' : 'pill-warn') : 'pill-warn'}`} data-testid="ask-model-status" title={s?.model ?? undefined}>
          {!s ? 'Checking model…' : s.available ? (s.live ? 'Live model' : 'Scripted demo') : 'Model not configured'}
        </span>
        {entries.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" data-testid="ask-clear" disabled={busy} onClick={() => { setEntries(() => []); input.current?.focus(); }}>
            New conversation
          </button>
        )}
      </div>

      {s && !s.available && s.reason && (
        <div className="ask-setup" role="status" data-testid="ask-unavailable">
          <strong>Ask AI isn't set up yet.</strong>
          <p>{s.reason}</p>
        </div>
      )}

      <ol className="chat-thread" aria-live="polite" aria-label="Messages">
        {entries.length === 0 && (
          <li className="chat-empty">
            <p><strong>What would you like to know about the leaks?</strong></p>
            <p className="muted small">Open View evidence to see the records behind a reply.</p>
          </li>
        )}
        {entries.map((e) => (
          <li key={e.id} className="chat-turn" data-testid="ask-entry" data-entry-id={e.id}>
            <div className="msg user" data-testid="ask-user-message"><span className="sr-only">You: </span>{e.question}</div>
            {!e.answer && !e.error && (
              <div className="msg agent pending" role="status"><span className="typing" aria-hidden="true"><i /><i /><i /></span> Working on it…</div>
            )}
            {e.error && <div className="msg agent error" tabIndex={-1}><p className="error-text" role="alert" data-testid="ask-error">{e.error}</p></div>}
            {e.answer && 'kind' in e.answer && (
              <div className="msg agent" tabIndex={-1} data-testid="ask-conversation-reply" data-kind={e.answer.kind}>
                <span className="sr-only">Agent: </span>{e.answer.renderedAnswer}
              </div>
            )}
            {e.answer && !('kind' in e.answer) && (
              <AnswerView
                a={e.answer}
                latest={e === lastAnswered}
                onOpenEvidence={(el, c) => setPanel({ entryId: e.id, selected: c ?? null, trigger: el })}
                onStartAction={onStartAction}
              />
            )}
          </li>
        ))}
      </ol>
      <div ref={threadEnd} />

      <div className="chat-composer">
        <div className="chat-suggestions" aria-label={hasEvidenceReply ? 'Suggested follow-ups' : 'Suggested questions'} role="group">
          {suggestions.map((q, i) => (
            <button key={q} type="button" className="chip" data-testid={hasEvidenceReply ? `ask-followup-${i}` : `ask-suggest-${i}`} disabled={busy || !ready} onClick={() => void ask(q)}>
              {q}
            </button>
          ))}
        </div>
        <form className="composer-row" onSubmit={(e) => { e.preventDefault(); void ask(question); }}>
          <label className="sr-only" htmlFor="ask-input">{entries.length ? 'Ask a follow-up' : 'Ask a question'}</label>
          <textarea
            id="ask-input"
            ref={input}
            data-testid="ask-input"
            rows={1}
            value={question}
            maxLength={500}
            placeholder={entries.length ? 'Ask a follow-up…' : 'Ask about the complaints, crews or next step…'}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(question); }
            }}
            disabled={busy || !canType}
            aria-describedby="ask-identity"
          />
          <button className="btn btn-primary" type="submit" data-testid="ask-submit" disabled={busy || !question.trim() || !canType}>
            {busy ? 'Sending…' : 'Send'}
          </button>
        </form>
        <p className="chat-scope muted" id="ask-identity" data-testid="ask-identity">
          {s?.identity.label ?? 'Simulated demo identity. No real sign-in.'} Read-only: answers can't change anything.
          <span className="kbd-hint"> Enter to send, Shift+Enter for a new line.</span>
        </p>
      </div>

      {panel && panelEntry && panelAnswer && (
        <EvidencePanel
          a={panelAnswer}
          facts={facts}
          selected={panel.selected}
          onSelect={(c) => setPanel((p) => (p ? { ...p, selected: c } : p))}
          onClose={closePanel}
          onOpenInContext={(t) => {
            const entryId = panel.entryId;
            setPanel(null);
            onOpenCitation(t, entryId);
          }}
        />
      )}
    </section>
  );
}

function AnswerView({ a, latest, onOpenEvidence, onStartAction }: {
  a: AskAnswer;
  latest: boolean;
  onOpenEvidence: (trigger: HTMLElement, c?: AskCitation) => void;
  onStartAction: (k: 'cr' | 'fo') => void;
}) {
  const isCr = a.serverDecision.availableAction === 'draft_change_request';
  const nums = numberCitations(a);
  const records = new Set(a.citations.map((c) => c.key)).size;
  return (
    <div className="msg agent" tabIndex={-1} data-testid="ask-answer" data-live={a.live} data-citations={a.citationCheck.status} data-follow-up={a.followUp ? 'true' : 'false'}>
      <span className="sr-only">Agent: </span>
      {a.support.status !== 'supported' && (
        <div className={`ask-support ${a.support.status}`} data-testid="ask-support" data-status={a.support.status} role="status">
          <strong>{a.support.status === 'unsupported' ? "This answer isn't supported by the records it read." : "Parts of this answer aren't supported by the records it read."}</strong>
          <ul data-testid="ask-support-missing">{a.support.missing.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </div>
      )}
      <Reply a={a} nums={nums} onRef={(c, el) => onOpenEvidence(el, c)} />
      {a.caveats.map((c, i) => (
        <p key={i} className="reply-caveat" data-testid="ask-caveat"><strong>Note:</strong> {c}</p>
      ))}
      <div className="reply-foot">
        <button type="button" className="btn btn-sm btn-evidence" data-testid="ask-view-evidence" onClick={(e) => onOpenEvidence(e.currentTarget)} aria-haspopup="dialog">
          View evidence
        </button>
        <span className="muted small">{records} record{records === 1 ? '' : 's'} · {a.toolCalls.length} read-only lookup{a.toolCalls.length === 1 ? '' : 's'}{a.followUp ? ' · follow-up' : ''}{a.omitted.length ? ` · ${a.omitted.length} unverified sentence${a.omitted.length === 1 ? '' : 's'} left out` : ''}</span>
      </div>
      {latest && a.support.status !== 'unsupported' && (
        <div className="ask-action" data-testid="ask-server-action" data-action={a.serverDecision.availableAction}>
          <p className="small">
            <strong>Next step the app allows:</strong> {isCr ? 'a draft change request for engineering review.' : 'a field-ops installation check (not a change request).'} You'll see a preview before anything is saved.
          </p>
          <button className="btn" type="button" data-testid="ask-start-action" onClick={() => onStartAction(isCr ? 'cr' : 'fo')}>
            {isCr ? 'Preview engineering request…' : 'Preview installation check…'}
          </button>
        </div>
      )}
    </div>
  );
}

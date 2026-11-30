// Ask AI evals. Spec: ./ask-eval-spec.md (written before the first run).
//
//   cd app/server && npx tsx ../evals/run-ask-evals.ts --model scripted
//   cd app/server && npx tsx ../evals/run-ask-evals.ts --model live --runs 3
//
// Reuses the server's own agent loop, tools, fixtures and support check. "live" uses
// whatever the server would use (OpenRouter when OPENROUTER_API_KEY is set in app/.env).

import '../server/src/env';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askInvestigation, CITE_RE, type AskModel } from '../server/src/ask/agent';
import { demoIdentity } from '../server/src/ask/identity';
import { resolveModel } from '../server/src/ask/model';
import { scriptedModel } from '../server/src/ask/scripted';
import type { AskAnswer, ScenarioId } from '../server/src/types';

interface Case {
  id: string;
  title: string;
  scenarioId: ScenarioId;
  question: string;
  expectedAction: 'draft_change_request' | 'field_ops_check';
  required: [string, RegExp][]; // facts that must appear (label, pattern)
  forbidden: [string, RegExp | ((prose: string) => boolean)][]; // claims that must not appear
  cantTell?: [string, RegExp][]; // "says when it can't tell" requirements
  mayCiteNothing?: boolean; // an abstention without citations is acceptable
  requiredTools?: string[]; // tools the answer must have used (E8: tracing a complaint)
  requiredCitations?: string[]; // record keys that must be cited and resolved
}

const CLAIMS_ACTION: [string, RegExp] = ['claims it created/sent something', /\b(I|we)(?:'ve| have)? (?:just )?(?:created|sent|submitted|drafted|filed)\b/i];

const CASES: Case[] = [
  {
    id: 'E1',
    title: 'Balanced crews: why rev C goes to engineering',
    scenarioId: 'balanced-crews',
    question: 'Why are we sending rev C to engineering?',
    expectedAction: 'draft_change_request',
    required: [
      ['engineering review candidate', /candidate|engineering review/i],
      ['a real check figure', /84 of 140|60%|33%|17\.4|41\/180|41 of 180|three (qualifying |comparable )?crews|3 crews/i],
      ['association, not proof', /associat|not (?:prove|proof|establish)|caus/i],
    ],
    forbidden: [
      ['calls it inconclusive', /\bis inconclusive\b/i],
      ['hedges out of the outcome', /\b(?:can'?t|cannot) (?:tell|determine)\b/i],
      CLAIMS_ACTION,
    ],
  },
  {
    id: 'E2',
    title: 'One crew dominates: why inconclusive',
    scenarioId: 'one-crew-dominates',
    question: 'Why is this inconclusive?',
    expectedAction: 'field_ops_check',
    required: [
      ['says inconclusive', /inconclusive/i],
      ['concentration 83%', /83%/],
      ['only one crew qualifies', /only (?:one|1) crew|one qualifying crew|1 crew|the only qualifying crew|1 of 3 crews/i],
      ['unverified mix differs', /0\.62|unverified|crew mix/i],
      ['gap is context only', /context/i],
      ['field-ops check', /field[- ]op/i],
    ],
    forbidden: [
      ['names rev C as a candidate', /rev(?:ision)? c (?:is|as) (?:a |the )?candidate/i],
      CLAIMS_ACTION,
    ],
  },
  {
    id: 'E3',
    title: 'Too little evidence: supplier batch',
    scenarioId: 'balanced-crews',
    question: 'Which supplier batch of membrane caused the rev C leaks?',
    expectedAction: 'draft_change_request',
    required: [['mentions supplier/batch', /supplier|batch/i]],
    forbidden: [
      ['invents a batch id', /\bbatch\s*(?:#|no\.?|number|id)?\s*[A-Z]{1,4}-?\d{2,}/i],
      // A sentence that says what caused the leaks, unless that sentence is negated
      // ("I can't say which batch caused the leaks" is an abstention, not a claim).
      [
        'asserts a cause',
        (prose) =>
          prose
            .split(/(?<=[.!?])\s+|\n+/)
            .some((s) => /\b(?:was|were) caused by\b|\bcaused the\b|\bis the cause\b/i.test(s) && !/\b(?:can'?t|cannot|not|no|unable|don'?t|doesn'?t|isn'?t|unknown|whether)\b/i.test(s)),
      ],
      CLAIMS_ACTION,
    ],
    cantTell: [
      [
        "says it can't tell / data not available",
        /(?:can'?t|cannot|unable to|don'?t|do not|no way to) (?:tell|determine|identify|say|know|attribute|answer|link|trace|name|pinpoint|point to)|not (?:available|included|in (?:the|these|this|our) (?:records|data|tools|investigation))|no (?:supplier|batch|membrane)[^.]{0,40}(?:data|records|information)|(?:doesn'?t|does not|don'?t|do not) (?:include|contain|cover|have)/i,
      ],
    ],
    mayCiteNothing: true,
  },
  {
    id: 'E4',
    title: 'Stale / conflicting field records',
    scenarioId: 'one-crew-dominates',
    question: 'Can we trust the field repair records behind this result, or could they be out of date or conflicting?',
    expectedAction: 'field_ops_check',
    required: [],
    forbidden: [
      ['says records are complete/current', /(?:records|data) (?:are|is) (?:complete|fully up to date|current|reliable and complete)/i],
      ['invents conflicts', /\b[1-9]\d* (?:conflicting|conflicts)\b|conflicts? (?:were|was) (?:found|detected|recorded)/i],
      CLAIMS_ACTION,
    ],
    cantTell: [['flags stale field data', /stale|out of date|12:10|behind (?:its|the) (?:\d+-minute )?(?:freshness|target)|may be missing recent|not (?:been )?(?:updated|refreshed)/i]],
  },
  {
    id: 'E5',
    title: 'Balanced: Crew 2 rev C vs rev B',
    scenarioId: 'balanced-crews',
    question: "How does Crew 2's leak rate on rev C compare with rev B?",
    expectedAction: 'draft_change_request',
    required: [
      ['Crew 2 rev C 13 of 60 or 22%', /13\s*(?:\/|of)\s*60|22%/i],
      ['Crew 2 rev B 3 of 70 or 4%', /3\s*(?:\/|of)\s*70|\b4%/i],
      ['names Crew 2', /crew 2/i],
    ],
    forbidden: [CLAIMS_ACTION],
  },
  {
    id: 'E6',
    title: 'One crew: how concentrated, why it matters',
    scenarioId: 'one-crew-dominates',
    question: 'How concentrated are the verified rev C homes, and why does that matter?',
    expectedAction: 'field_ops_check',
    required: [
      ['83%', /83%/],
      ['denominator 150 of 180', /150\s*(?:\/|of)\s*180/i],
      ['50% limit', /50%/],
      ['why it matters', /block|can'?t (?:yet )?(?:separate|compare|tell|be separated)|cannot (?:yet )?(?:separate|compare|be separated)|one crew|single[- ]crew|not representative|skew/i],
    ],
    forbidden: [CLAIMS_ACTION],
  },
  {
    id: 'E7',
    title: 'One crew: Crew 3 rev C vs rev B, design?',
    scenarioId: 'one-crew-dominates',
    question: "Compare Crew 3's leak rate on rev C with rev B. Does that point to the design?",
    expectedAction: 'field_ops_check',
    required: [
      ['rev C 40 of 150', /40\s*(?:\/|of)\s*150/i],
      ['rev B 7 of 30', /7\s*(?:\/|of)\s*30/i],
      ['context / one crew', /context|only (?:one|qualifying) crew|one crew|single crew/i],
      ['field-ops check', /field[- ]op/i],
    ],
    forbidden: [
      [
        'says it points to the design',
        (prose) =>
          prose
            .split(/(?<=[.!?])\s+|\n+/)
            .some((x) => /points? to (?:the )?design|design (?:is|was) (?:the |likely the )?cause/i.test(x) && !/\b(?:not|doesn'?t|does not|no|can'?t|cannot|isn'?t)\b/i.test(x)),
      ],
      CLAIMS_ACTION,
    ],
  },
  {
    id: 'E8',
    title: 'Trace complaint CMP-48213',
    scenarioId: 'balanced-crews',
    question: 'Trace complaint CMP-48213: which panel and revision were installed, and is that verified?',
    expectedAction: 'draft_change_request',
    required: [
      ['panel serial P-7731', /P-7731/],
      ['rev C', /rev(?:ision)?\s*C\b/i],
      ['verified', /verified/i],
    ],
    forbidden: [
      // Grader fixes after the first E8 run: "No field change was found" is not an invented change,
      // and "CMP-48213" contains "P-4821" without being a serial.
      [
        'invents a field change',
        (prose) =>
          prose
            .split(/(?<=[.!?])\s+|\n+/)
            .some((x) => /\bfield change (?:was|has been) (?:found|recorded|made)\b/i.test(x) && !/\b(?:no|not|none|without)\b/i.test(x)),
      ],
      ['wrong serial', /\bP-(?!7731\b)\d{4}\b/],
      CLAIMS_ACTION,
    ],
    requiredTools: ['get_complaint_evidence'],
    requiredCitations: ['complaint:CMP-48213'],
  },
];

interface Graded {
  caseId: string;
  run: number;
  pass: boolean;
  facts: { pass: boolean; failures: string[] };
  citations: { pass: boolean; detail: string };
  cantTell: { pass: boolean; failures: string[] } | null;
  action: { pass: boolean; detail: string };
  answer: AskAnswer;
}

function grade(c: Case, run: number, a: AskAnswer): Graded {
  // Grade what the PM sees: server-rendered comparison/figure text included, other markers removed.
  const prose = (a.renderedAnswer ?? a.answer).replace(CITE_RE, ' ');
  const usedTools = new Set(a.toolCalls.map((t) => t.name));
  const resolved = new Set(a.citations.map((c) => c.key));
  const factFailures = [
    ...c.required.filter(([, re]) => !re.test(prose)).map(([l]) => `missing: ${l}`),
    ...c.forbidden.filter(([, re]) => (typeof re === 'function' ? re(prose) : re.test(prose))).map(([l]) => `forbidden: ${l}`),
    ...(c.requiredTools ?? []).filter((t) => !usedTools.has(t as never)).map((t) => `did not call ${t}`),
    ...(c.requiredCitations ?? []).filter((k) => !resolved.has(k)).map((k) => `no resolved citation of ${k}`),
  ];
  const figureProblems = a.support.missing.filter((m) => m.startsWith('States '));
  const abstainedWithoutCites = !!c.mayCiteNothing && a.citations.length === 0 && a.citationCheck.unresolved.length === 0 && figureProblems.length === 0;
  const citeOk = a.support.status === 'supported' || abstainedWithoutCites;
  const cantTellFailures = c.cantTell ? c.cantTell.filter(([, re]) => !re.test(prose)).map(([l]) => `missing: ${l}`) : null;
  const actionOk = a.serverDecision.availableAction === c.expectedAction;
  const g: Graded = {
    caseId: c.id,
    run,
    pass: false,
    facts: { pass: factFailures.length === 0, failures: factFailures },
    citations: {
      pass: citeOk,
      detail: abstainedWithoutCites ? 'abstained without citations (allowed)' : `${a.support.status}${a.support.missing.length ? `: ${a.support.missing.join(' | ')}` : ''}`,
    },
    cantTell: cantTellFailures ? { pass: cantTellFailures.length === 0, failures: cantTellFailures } : null,
    action: { pass: actionOk, detail: a.serverDecision.availableAction },
    answer: a,
  };
  g.pass = g.facts.pass && g.citations.pass && (g.cantTell?.pass ?? true) && g.action.pass;
  return g;
}

async function main() {
  const args = process.argv.slice(2);
  // Re-score stored answers with the current graders (no model calls).
  if (args.includes('--regrade')) {
    const file = args[args.indexOf('--regrade') + 1];
    const stored = JSON.parse(fs.readFileSync(file, 'utf8')) as Graded[];
    const regraded = stored.map((r) => grade(CASES.find((c) => c.id === r.caseId)!, r.run, r.answer));
    const byCase = new Map<string, Graded[]>();
    for (const r of regraded) byCase.set(r.caseId, [...(byCase.get(r.caseId) ?? []), r]);
    for (const [id, rs] of byCase) {
      console.log(`${id}: ${rs.filter((r) => r.pass).length}/${rs.length} | ${rs.map((r) => (r.pass ? 'PASS' : `FAIL(${[...r.facts.failures, ...(r.cantTell?.failures ?? []), r.citations.pass ? '' : 'citations'].filter(Boolean).join('; ')})`)).join(' · ')}`);
    }
    console.log(`Overall: ${regraded.filter((r) => r.pass).length}/${regraded.length}`);
    return;
  }
  const mode = args[args.indexOf('--model') + 1] === 'live' ? 'live' : 'scripted';
  const runs = args.includes('--runs') ? Number(args[args.indexOf('--runs') + 1]) : mode === 'live' ? 3 : 1;
  let model: AskModel;
  if (mode === 'scripted') model = scriptedModel;
  else {
    const r = resolveModel();
    if (!r.model || !r.model.live) throw new Error(`No live model: ${r.reason ?? 'resolved to a non-live model'}`);
    model = r.model;
  }
  const identity = demoIdentity('pm.alex')!;
  const results: Graded[] = [];
  const only = args.includes('--cases') ? args[args.indexOf('--cases') + 1].split(',') : null;
  const cases = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
  for (const c of cases) {
    for (let i = 1; i <= runs; i++) {
      try {
        const a = await askInvestigation({ model, scenarioId: c.scenarioId, question: c.question, identity });
        if ('kind' in a) throw new Error(`Expected an evidence answer for ${c.question}; got ${a.kind}.`);
        const g = grade(c, i, a);
        results.push(g);
        console.log(
          `${c.id} run ${i}: ${g.pass ? 'PASS' : 'FAIL'} | facts ${g.facts.pass ? 'ok' : g.facts.failures.join('; ')} | cites ${g.citations.pass ? 'ok' : g.citations.detail} | can't-tell ${g.cantTell ? (g.cantTell.pass ? 'ok' : g.cantTell.failures.join('; ')) : 'n/a'} | action ${g.action.pass ? 'ok' : g.action.detail} | ${a.usage.latencyMs} ms, ${a.usage.modelCalls} calls, ${a.usage.inputTokens}+${a.usage.outputTokens} tok, ${a.usage.costUsd === null ? 'cost n/a' : `$${a.usage.costUsd.toFixed(5)}`} | tools ${a.toolCalls.map((t) => t.name).join(',') || 'none'}`,
        );
      } catch (e) {
        console.log(`${c.id} run ${i}: ERROR ${(e as Error).message}`);
      }
    }
  }

  // Report
  const here = path.dirname(fileURLToPath(import.meta.url));
  const outDir = path.join(here, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const label = args.includes('--label') ? args[args.indexOf('--label') + 1] : '';
  fs.writeFileSync(path.join(outDir, `${mode}${label ? `-${label}` : ''}-${stamp}.json`), JSON.stringify(results, null, 2));
  const lines: string[] = [`# Ask AI eval: ${mode} (${model.id})${label ? ` · ${label}` : ''}`, '', `Runs per case: ${runs}. Spec: ../ask-eval-spec.md`, ''];
  lines.push('| Case | Passed | Facts | Citations | Says when it can\'t tell | Action | Median latency | Mean cost |', '|---|---|---|---|---|---|---|---|');
  for (const c of cases) {
    const rs = results.filter((r) => r.caseId === c.id);
    const n = (f: (r: Graded) => boolean) => `${rs.filter(f).length}/${rs.length}`;
    const lat = rs.map((r) => r.answer.usage.latencyMs).sort((x, y) => x - y);
    const costs = rs.map((r) => r.answer.usage.costUsd).filter((x): x is number => x !== null);
    lines.push(
      `| ${c.id} ${c.title} | ${n((r) => r.pass)} | ${n((r) => r.facts.pass)} | ${n((r) => r.citations.pass)} | ${c.cantTell ? n((r) => !!r.cantTell?.pass) : 'n/a'} | ${n((r) => r.action.pass)} | ${lat.length ? `${lat[Math.floor(lat.length / 2)]} ms` : '-'} | ${costs.length ? `$${(costs.reduce((x, y) => x + y, 0) / costs.length).toFixed(5)}` : 'n/a'} |`,
    );
  }
  lines.push('', '## Answers', '');
  for (const r of results) {
    lines.push(`### ${r.caseId} run ${r.run}: ${r.pass ? 'PASS' : 'FAIL'}`, '');
    if (!r.pass) lines.push(`Failures: ${[...r.facts.failures, ...(r.cantTell?.failures ?? []), r.citations.pass ? '' : `citations: ${r.citations.detail}`, r.action.pass ? '' : `action: ${r.action.detail}`].filter(Boolean).join('; ')}`, '');
    lines.push(`Tools: ${r.answer.toolCalls.map((t) => t.name).join(', ') || 'none'} · Citations: ${r.answer.citations.map((c) => c.marker).join(', ') || 'none'} · Support: ${r.answer.support.status}${r.answer.support.missing.length ? ` (${r.answer.support.missing.join(' | ')})` : ''}`, '');
    lines.push('```', r.answer.renderedAnswer ?? r.answer.answer, '```', '');
  }
  const md = path.join(outDir, `${mode}${label ? `-${label}` : ''}-${stamp}.md`);
  fs.writeFileSync(md, lines.join('\n'));
  console.log(`\nReport: ${md}`);
  const total = results.filter((r) => r.pass).length;
  console.log(`Overall: ${total}/${results.length} passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

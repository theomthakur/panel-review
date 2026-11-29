// Deterministic stand-in for the model, used ONLY by automated tests
// (ASK_MODEL=scripted). It drives the same tool loop as the live model: it asks
// for tools, reads their JSON results, and writes an answer that cites record
// keys it saw. Answers are labelled live:false so they can't pass as live output.

import type Anthropic from '@anthropic-ai/sdk';
import type { AskModel } from './agent';

type Msg = Anthropic.Beta.Messages.BetaMessage;
type Param = Anthropic.Beta.Messages.BetaMessageParam;

let seq = 0;

function message(content: unknown[], stop: 'tool_use' | 'end_turn'): Msg {
  return {
    id: `msg_scripted_${++seq}`,
    type: 'message',
    role: 'assistant',
    model: 'scripted-test-model',
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 },
  } as unknown as Msg;
}

function toolUse(name: string, input: Record<string, unknown>) {
  return { type: 'tool_use', id: `toolu_scripted_${++seq}`, name, input };
}

/** Parse every tool_result JSON the loop has sent back so far, keyed by tool name. */
function results(messages: Param[]): Record<string, any> {
  const names = new Map<string, string>();
  const out: Record<string, any> = {};
  for (const m of messages) {
    if (!Array.isArray(m.content)) continue;
    for (const b of m.content as any[]) {
      if (b.type === 'tool_use') names.set(b.id, b.name);
      if (b.type === 'tool_result') {
        const name = names.get(b.tool_use_id);
        if (name && typeof b.content === 'string') out[name] = JSON.parse(b.content);
      }
    }
  }
  return out;
}

function answer(question: string, r: Record<string, any>): string {
  const d = r.get_decision_checks;
  const crews = r.get_crew_breakdown;
  const complaint = r.search_complaints?.items?.[0]?.recordKey as string | undefined;
  const checks: any[] = d.checks.map((c: any) => ({ key: c.recordKey, ...c.citeFields }));
  const cite = (c: any, field = 'summary') => `[[${c.key}|${field}]]`;
  const crewRows: any[] = crews.crews.map((c: any) => ({ key: c.recordKey, ...c.citeFields }));
  const askedAboutEngineering = /engineering|rev(ision)? ?c/i.test(question) && !/inconclusive/i.test(question);
  const hl = crews.headlineRecord.citeFields;
  const headline = `${hl.revC} [[headline:rates|revC]] vs ${hl.revB} [[headline:rates|revB]]`;

  if (d.outcome === 'inconclusive') {
    const target = d.fieldOpsTarget;
    const blockers = checks.filter((c) => c.effect === 'blocks');
    const context = checks.filter((c) => c.effect === 'context');
    const top = crewRows.find((c) => c.key === `crew:${target?.crewId}`);
    return [
      askedAboutEngineering
        ? `We are not sending rev C to engineering: the server's outcome is inconclusive, so no revision is named.`
        : `The comparison is inconclusive even though the headline is ${headline}.`,
      `Each of these blocks a recommendation on its own: ${blockers.map((c) => `${c.label.toLowerCase()} ${cite(c)}`).join('; ')}.`,
      `\nMost verified rev C homes came from one crew [[figure:concentration|statement]], so a rev C vs rev B comparison mostly measures that crew.`,
      context.length && top
        ? `The within-crew gap is context only ${cite(context[0], 'basis')}: in ${top.crew}, rev C is ${top.revC} ${cite(top, 'revC')} and rev B is ${top.revB} ${cite(top, 'revB')}.`
        : '',
      complaint ? `Example verified complaint: [[${complaint}|textRedacted]].` : '',
      `What's missing: panel serials on most Crew 1 and 2 jobs, so their complaints can't be tied to a revision. Field operations should check installation on ${target?.crewName ?? 'the dominant crew'} (${target?.region ?? ''}) homes.`,
    ]
      .filter(Boolean)
      .join(' ');
  }
  const comparable = crewRows.filter((c) => c.comparable === 'true' || c.comparable === true);
  return [
    askedAboutEngineering
      ? `Rev C goes to engineering review because every server check passes: ${checks.map((c) => cite(c, 'status')).join(' ')}.`
      : `This is not inconclusive: the server's outcome is a candidate for engineering review, because every check passes: ${checks.map((c) => cite(c, 'status')).join(' ')}.`,
    `The gap holds within each comparable crew: ${comparable.map((c) => `${c.crew} ${c.revC} ${cite(c, 'revC')} vs ${c.revB} ${cite(c, 'revB')}`).join('; ')}.`,
    complaint ? `Example verified complaint: [[${complaint}|textRedacted]].` : '',
    `This shows association, not cause, and ${d.coverage.totalComplaints - d.coverage.byGrade.verified} complaints are not verified.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** "41 of 180 rev C homes (23%) vs 9 of 210 rev B homes (4%)", copied from the server's comparison record. */
function overallText(r: Record<string, any>): string {
  const st: string = r.get_crew_breakdown.comparisons.find((c: any) => c.recordKey === 'comparison:overall').statement;
  const m = st.match(/Rev C: (\d+ of \d+)[^(]*\((\d+%)\).*Rev B: (\d+ of \d+)[^(]*\((\d+%)\)/);
  return m ? `${m[1]} rev C homes (${m[2]}) vs ${m[3]} rev B homes (${m[4]})` : 'see the comparison';
}

export const scriptedModel: AskModel = {
  id: 'scripted-test-model',
  live: false,
  create: async (params) => {
    const msgs = params.messages as Param[];
    // The current question is the last plain-text user message (earlier ones are history).
    const lastText = [...msgs].reverse().find((m) => m.role === 'user' && typeof m.content === 'string');
    const question = typeof lastText?.content === 'string' ? lastText.content : '';
    const isFollowUp = msgs.filter((m) => m.role === 'user' && typeof m.content === 'string').length > 1;
    const r = results(msgs);
    // Test-only: a deliberately unsupported answer (an invented rate, a record never
    // retrieved, a field that doesn't exist) so the UI's "what's missing" path is testable.
    if (/unsupported test/i.test(question)) {
      if (!r.get_crew_breakdown) return message([toolUse('get_crew_breakdown', {})], 'tool_use');
      return message(
        [{ type: 'text', text: 'Crew 3 leaks at 31% on rev C [[crew:crew-3|revC]]. For detail, see [[complaint:CMP-48999|textRedacted]] and [[crew:crew-3|leakRate]], or the rev C record [[crew:crew-3|revC]].' }],
        'end_turn',
      );
    }
    // "Trace CMP-48213 back to its drawing": one complaint's design trace, in a few sentences.
    const traceId = question.match(/CMP-\d{5}/)?.[0];
    if (traceId && /trace|drawing|revision|follow/i.test(question)) {
      if (!r.get_complaint_evidence) return message([toolUse('get_complaint_evidence', { complaintId: traceId })], 'tool_use');
      const f = r.get_complaint_evidence.citeFields ?? {};
      const key = r.get_complaint_evidence.recordKey;
      if (!key) return message([{ type: 'text', text: `I couldn't find ${traceId} in this investigation.` }], 'end_turn');
      const status = String(f.trace ?? '').split(':')[0];
      const text =
        status === 'conflict'
          ? [
              `I can't verify the revision for ${traceId}: NetSuite and Arena disagree [[${key}|trace]].`,
              `The factory record says rev C was built before Arena released rev C [[${key}|build_to_plm_revision]].`,
              `Manufacturing engineering should check the work order with the Arena change analyst [[${key}|whoChecks]]. The full trace is under View evidence.`,
            ]
          : status === 'drawing_missing'
            ? [
                `The revision for ${traceId} is still verified: Procore, NetSuite and Arena agree on rev C [[${key}|trace]].`,
                `Only the SolidWorks drawing link is missing, so engineering can't open the exact drawing behind that release [[${key}|release_to_drawing]].`,
                `Design engineering should relink the released drawing in PDM [[${key}|whoChecks]]. The full trace is under View evidence.`,
              ]
            : [
                `${traceId} traces cleanly: the installed panel, the factory build, the Arena release and its SolidWorks drawing all agree [[${key}|trace]].`,
                `Arena shows the released parts list and the change order behind it [[${key}|build_to_plm_revision]].`,
                `The full trace, with a link to each record, is under View evidence.`,
              ];
      return message([{ type: 'text', text: text.join(' ') }], 'end_turn');
    }
    if (!r.get_decision_checks) {
      return message([toolUse('get_decision_checks', {}), toolUse('get_crew_breakdown', {})], 'tool_use');
    }
    if (!r.search_complaints) {
      const crew = r.get_decision_checks.fieldOpsTarget?.crewId ?? 'crew-1';
      return message([toolUse('search_complaints', { grade: 'verified', crewId: crew, revision: 'C', limit: 3 })], 'tool_use');
    }
    // "Tell me about the complaints": a short plain summary from the server's counts.
    if (!isFollowUp && /about the complaints|summari[sz]e the complaints/i.test(question)) {
      const cov = r.get_decision_checks.coverage;
      const g = cov.byGrade;
      const inconclusive = r.get_decision_checks.outcome === 'inconclusive';
      const share = `${(cov.totalComplaints ? (g.verified / cov.totalComplaints) * 100 : 0).toFixed(0)}%`;
      return message([{ type: 'text', text: [
        `There are ${cov.totalComplaints} leak complaints, and ${g.verified} of them (${share}) can be traced to the panel revision installed in the home [[figure:complaints|statement]].`,
        `In those homes, rev C leaks more often: ${overallText(r)} [[comparison:overall|statement]].`,
        inconclusive
          ? `But most of those rev C homes came from one crew, so we can't yet say the design is the cause [[decision:outcome|outcome]].`
          : `The gap holds within every crew, so rev C is a candidate for engineering review [[decision:outcome|outcome]].`,
      ].join(' ') }], 'end_turn');
    }
    // A follow-up asking about the dominant/top crew answers from crew records only.
    if (isFollowUp && /which crew|that crew|the crew/i.test(question)) {
      const share = (c: any) => parseFloat(String(c.citeFields.shareOfVerifiedRevC));
      const top = (r.get_crew_breakdown.crews as any[]).slice().sort((a, b) => share(b) - share(a))[0];
      const key = top.recordKey;
      return message([{ type: 'text', text: `Following up: the crew with the largest share of verified rev C homes is ${top.citeFields.crew} [[${key}|crew]], with ${top.citeFields.shareOfVerifiedRevC} [[${key}|shareOfVerifiedRevC]]. Its rev C result is ${top.citeFields.revC} [[${key}|revC]].` }], 'end_turn');
    }
    return message([{ type: 'text', text: answer(question, r) }], 'end_turn');
  },
};

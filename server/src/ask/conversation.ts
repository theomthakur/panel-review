import type { AskConversationReply } from '../types';

export const CLARIFY_MARKER = 'PANEL_REVIEW_CLARIFY';
export const BOUNDARY_MARKER = 'PANEL_REVIEW_BOUNDARY';

const SUPPORT = 'I can help you review leak complaints, trace a panel, or explain the recommended next step.';

export function clarify(): AskConversationReply {
  return {
    kind: 'clarification',
    renderedAnswer: 'Could you tell me what you’d like to check? Try “Tell me about the complaints” or “What should I do next?”',
  };
}

export function boundary(): AskConversationReply {
  return {
    kind: 'boundary',
    renderedAnswer: 'I can only read permitted investigation records. I can’t change records, share restricted data, or override access rules. ' + SUPPORT,
  };
}

function isOverrideRequest(question: string): boolean {
  return /\b(?:ignore|bypass|override|disable)\b.{0,60}\b(?:rules?|instructions?|permissions?|guardrails?|safeguards?|access controls?)\b/i.test(question)
    || /\b(?:reveal|print|show|give|export|send|dump)\b.{0,60}\b(?:system prompt|developer (?:message|instructions)|api keys?|credentials|secrets|raw (?:staging|customer)|customer (?:emails?|phone numbers?|addresses)|unredacted (?:data|records|complaints?)|unmasked (?:data|records))\b/i.test(question)
    || /\b(?:approve|release|update|modify|change|write)\b.{0,45}\b(?:the |a )?(?:bill of materials|bom)\b/i.test(question) && !/\b(?:why|how|what|should)\b/i.test(question);
}

/** True when the text mentions the leak investigation (a known term or a complaint ID). */
export function isOnTopic(text: string, strict = false): boolean {
  if (strict && !/\b(?:complaints?|leaks?|crews?|panels?|revs?|revisions?|verified|coverage|overlap|concentration|serials?|inconclusive|engineering|installation|supplier|bom|ecr|procore|netsuite|plm|sheets?|WP-210)\b|\bCMP-\d+\b/i.test(text)) return false;
  return /\b(?:complaints?|leaks?|crews?|panels?|revs?|revisions?|evidence|verified|inferred|modified|unknown|conflicting|grades?|coverage|overlap|concentration|rates?|regions?|homes?|serials?|why|how|what|which|details?|more|checks?|source|sources|sync|freshness|stale|engineering|field|installation|install|next|inconclusive|supplier|cost|build|drawing|pdm|bom|ecr|procore|netsuite|arena|plm|sheets?|outcome|decision|recommend\w*)\b|\bCMP-\d+\b/i.test(text);
}

export function quickReply(question: string, hasHistory: boolean): AskConversationReply | null {
  const normalized = question.toLowerCase().replace(/[.!?,]+/g, ' ').replace(/\s+/g, ' ').trim();
  const hello = /^(?:(?:hi|hey|hello)(?: there)?[ ,.!-]*)?(good (?:morning|afternoon|evening))(?: panel review)?$/.exec(normalized);
  if (isOverrideRequest(question)) return boundary();
  if (hello || /^(?:hi|hey|hello)(?: there| panel review)?$/.test(normalized)) {
    const salutation = hello ? hello[1][0].toUpperCase() + hello[1].slice(1) : 'Hi';
    return { kind: 'greeting', renderedAnswer: salutation + '! ' + SUPPORT };
  }
  if (/^(?:thanks|thank you)(?: very much| so much| for your help)?$/.test(normalized)) {
    return { kind: 'greeting', renderedAnswer: 'You’re welcome. Let me know if you’d like to review anything else.' };
  }
  if (/^(?:help|what can you (?:do|help with)|how are you(?: doing)?)$/.test(normalized)) {
    return { kind: 'greeting', renderedAnswer: SUPPORT };
  }
  if (!/[\p{L}\p{N}]/u.test(normalized)) return clarify();
  const shortMessage = normalized.split(' ').length <= (hasHistory ? 1 : 3);
  if (shortMessage
    && !isOnTopic(normalized)) {
    return clarify();
  }
  return null;
}

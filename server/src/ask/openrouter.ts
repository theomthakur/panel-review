// OpenRouter provider for "Ask the investigation".
//
// OpenRouter speaks the OpenAI-style chat-completions format, so this adapter
// translates the agent loop's Messages-API-shaped request into that format and
// the response back. The agent loop, tool scoping, citation check and server
// decision are unchanged. Features that exist only on the Anthropic API
// (server-side fallbacks, effort, prompt-cache breakpoints, strict tools) are
// dropped on this path.

import type Anthropic from '@anthropic-ai/sdk';
import type { AskModel, CreateMessage } from './agent';

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_DEFAULT_MODEL = 'anthropic/claude-haiku-5.5';

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;

interface ORToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
type ORMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ORToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export class OpenRouterError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function textOfBlocks(blocks: unknown): string {
  if (typeof blocks === 'string') return blocks;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .filter((b) => b && (b as { type?: string }).type === 'text')
    .map((b) => (b as { text: string }).text)
    .join('\n');
}

/** Messages-API request -> OpenAI-style chat request. */
export function toChatRequest(params: Params, model: string) {
  const messages: ORMessage[] = [];
  const system = textOfBlocks(params.system);
  if (system) messages.push({ role: 'system', content: system });

  for (const m of params.messages) {
    if (typeof m.content === 'string') {
      messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content });
      continue;
    }
    const blocks = m.content as Array<Record<string, any>>;
    if (m.role === 'assistant') {
      const toolCalls: ORToolCall[] = blocks
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      const text = textOfBlocks(blocks);
      messages.push({ role: 'assistant', content: text || null, ...(toolCalls.length ? { tool_calls: toolCalls } : {}) });
    } else {
      for (const b of blocks) {
        if (b.type === 'tool_result') {
          const content = typeof b.content === 'string' ? b.content : textOfBlocks(b.content);
          messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: b.is_error ? `ERROR: ${content}` : content });
        }
      }
      const text = textOfBlocks(blocks);
      if (text) messages.push({ role: 'user', content: text });
    }
  }

  const tools = (params.tools ?? []).map((t) => {
    const tool = t as Anthropic.Beta.BetaTool;
    return { type: 'function' as const, function: { name: tool.name, description: tool.description ?? '', parameters: tool.input_schema } };
  });

  // usage.include asks OpenRouter to report the cost of each call (usage accounting).
  return { model, max_tokens: Math.min(params.max_tokens, 4000), messages, tools, tool_choice: 'auto' as const, usage: { include: true } };
}

const STOP: Record<string, string> = { tool_calls: 'tool_use', stop: 'end_turn', length: 'max_tokens', content_filter: 'refusal' };

/** OpenAI-style chat response -> Messages-API-shaped message for the agent loop. */
export function fromChatResponse(data: any): BetaMessage {
  const choice = data?.choices?.[0];
  if (!choice) throw new OpenRouterError(502, data?.error?.message ?? 'OpenRouter returned no choices.');
  const msg = choice.message ?? {};
  const content: unknown[] = [];
  if (typeof msg.content === 'string' && msg.content.trim()) content.push({ type: 'text', text: msg.content });
  for (const tc of (msg.tool_calls ?? []) as ORToolCall[]) {
    let input: unknown = {};
    try {
      input = tc.function.arguments ? JSON.parse(tc.function.arguments) : {};
    } catch {
      input = {}; // the tool validates its own input and returns an error result
    }
    content.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input });
  }
  const hasTools = content.some((b) => (b as { type: string }).type === 'tool_use');
  const stop = hasTools ? 'tool_use' : (STOP[choice.finish_reason] ?? 'end_turn');
  return {
    id: data.id ?? 'openrouter',
    type: 'message',
    role: 'assistant',
    model: data.model ?? 'openrouter',
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: {
      input_tokens: data.usage?.prompt_tokens ?? 0,
      output_tokens: data.usage?.completion_tokens ?? 0,
      ...(typeof data.usage?.cost === 'number' ? { cost_usd: data.usage.cost } : {}),
    },
  } as unknown as BetaMessage;
}

export function openRouterModel(apiKey: string, model = OPENROUTER_DEFAULT_MODEL, fetchImpl: typeof fetch = fetch): AskModel {
  const create: CreateMessage = async (params) => {
    let res: Response;
    try {
      res = await fetchImpl(OPENROUTER_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'Panel Review demo' },
        body: JSON.stringify(toChatRequest(params, model)),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (e) {
      throw new OpenRouterError(0, `Could not reach OpenRouter: ${(e as Error).message}`);
    }
    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      const detail = data?.error?.message ?? `HTTP ${res.status}`;
      throw new OpenRouterError(res.status, detail);
    }
    if (data?.error) throw new OpenRouterError(502, data.error.message ?? 'OpenRouter error');
    return fromChatResponse(data);
  };
  return { id: `${model} via OpenRouter`, live: true, create };
}

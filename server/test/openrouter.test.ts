import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { askInvestigation } from '../src/ask/agent';
import { demoIdentity } from '../src/ask/identity';
import { OPENROUTER_DEFAULT_MODEL, OPENROUTER_URL, OpenRouterError, openRouterModel, toChatRequest } from '../src/ask/openrouter';
import { setModelForTests } from '../src/ask/model';
import { scriptedModel } from '../src/ask/scripted';
import { listening } from './listening';

const app = await listening(createApp());

afterEach(() => setModelForTests(scriptedModel));

/** A fake OpenRouter: first turn calls two tools, second turn answers citing what came back. */
function fakeOpenRouter(calls: Array<{ url: string; body: any; auth: string | null }>): typeof fetch {
  let turn = 0;
  return (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    calls.push({ url, body, auth: new Headers(init.headers).get('Authorization') });
    turn++;
    const message =
      turn === 1
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'call_1', type: 'function', function: { name: 'get_decision_checks', arguments: '{}' } },
              { id: 'call_2', type: 'function', function: { name: 'get_crew_breakdown', arguments: '{}' } },
            ],
          }
        : { role: 'assistant', content: 'Inconclusive: one crew dominates [[check:concentration]] and Crew 3 [[crew:crew-3]] is the only comparable crew.' };
    return new Response(
      JSON.stringify({ id: `gen-${turn}`, model: 'anthropic/claude-haiku-5.5', choices: [{ finish_reason: turn === 1 ? 'tool_calls' : 'stop', message }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;
}

describe('OpenRouter provider', () => {
  it('defaults to Claude Haiku 5.5', () => {
    expect(OPENROUTER_DEFAULT_MODEL).toBe('anthropic/claude-haiku-5.5');
  });

  it('runs the same tool loop through OpenRouter and keeps the citation check', async () => {
    const calls: Array<{ url: string; body: any; auth: string | null }> = [];
    const model = openRouterModel('sk-or-test', OPENROUTER_DEFAULT_MODEL, fakeOpenRouter(calls));
    const reply = await askInvestigation({ model, scenarioId: 'one-crew-dominates', question: 'Why is this inconclusive?', identity: demoIdentity('pm.alex')! });
    if ('kind' in reply) throw new Error('expected an investigation answer, got a chat reply');
    const a = reply;

    expect(calls[0].url).toBe(OPENROUTER_URL);
    expect(calls[0].auth).toBe('Bearer sk-or-test');
    expect(calls[0].body.model).toBe('anthropic/claude-haiku-5.5');
    expect(calls[0].body.tools.map((t: any) => t.function.name)).toEqual(['get_decision_checks', 'get_crew_breakdown', 'search_complaints', 'get_complaint_evidence']);
    expect(calls[0].body.messages[0].role).toBe('system');
    // Second request carries the assistant tool calls and one tool message per call.
    const second = calls[1].body.messages;
    expect(second.filter((m: any) => m.role === 'tool').map((m: any) => m.tool_call_id)).toEqual(['call_1', 'call_2']);
    expect(second.find((m: any) => m.role === 'assistant').tool_calls).toHaveLength(2);

    if ('kind' in a) throw new Error('Expected an evidence answer');
    expect(a.toolCalls.map((t) => t.name)).toEqual(['get_decision_checks', 'get_crew_breakdown']);
    expect(a.citationCheck).toEqual({ status: 'passed', checked: 2, unresolved: [] });
    expect(a.model).toBe('anthropic/claude-haiku-5.5');
    expect(a.live).toBe(true);
    expect(a.serverDecision.availableAction).toBe('field_ops_check');
  });

  it('turns an HTTP error into an OpenRouterError with the status', async () => {
    const failing = (async () => new Response(JSON.stringify({ error: { message: 'No auth credentials found' } }), { status: 401 })) as unknown as typeof fetch;
    const model = openRouterModel('bad', OPENROUTER_DEFAULT_MODEL, failing);
    await expect(model.create(toChatRequestParams())).rejects.toMatchObject({ status: 401, message: 'No auth credentials found' });
    expect(new OpenRouterError(401, 'x')).toBeInstanceOf(Error);
  });

  it('a 401 from OpenRouter reaches the PM as a setup hint, not a crash', async () => {
    const failing = (async () => new Response(JSON.stringify({ error: { message: 'No auth credentials found' } }), { status: 401 })) as unknown as typeof fetch;
    setModelForTests(openRouterModel('bad', OPENROUTER_DEFAULT_MODEL, failing));
    const res = await request(app).post('/api/scenarios/balanced-crews/ask').send({ question: 'Why?' });
    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain('Check OPENROUTER_API_KEY');
  });

  it('with no key, status explains exactly where to paste it', async () => {
    setModelForTests(null, 'No model key yet. Paste your OpenRouter key after OPENROUTER_API_KEY= in /x/app/.env, save the file, and restart the app.');
    const status = (await request(app).get('/api/ask/status')).body;
    expect(status.available).toBe(false);
    expect(status.reason).toContain('OPENROUTER_API_KEY=');
  });
});

function toChatRequestParams() {
  const params = { model: 'x', max_tokens: 100, messages: [{ role: 'user' as const, content: 'hi' }] };
  // sanity: the translation keeps the user message
  expect(toChatRequest(params as never, 'm').messages).toEqual([{ role: 'user', content: 'hi' }]);
  return params as never;
}

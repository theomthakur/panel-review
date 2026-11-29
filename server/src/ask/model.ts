// Which model answers "Ask the investigation", in order:
//
// 1. OpenRouter (OPENROUTER_API_KEY in app/.env): Claude Haiku 5.5 by default
//    (OPENROUTER_MODEL overrides it).
// 2. Anthropic API directly: Claude Opus 5.5 through the official SDK, when
//    Anthropic credentials are present (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN,
//    or an `ant auth login` profile).
// 3. Neither: the panel shows a setup message naming the file to edit.
// - ASK_MODEL=scripted: a deterministic scripted model for automated tests only.
//   Every answer it produces is labelled live:false / "scripted-test-model".

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { LIVE_MODEL, type AskModel } from './agent';
import { scriptedModel } from './scripted';
import { OPENROUTER_DEFAULT_MODEL, openRouterModel } from './openrouter';
import { ENV_FILE } from '../env';

export interface ModelStatus {
  model: AskModel | null;
  reason: string | null;
}

function hasCredentials(): boolean {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return true;
  if (process.env.ANTHROPIC_FEDERATION_RULE_ID) return true;
  // `ant auth login` stores a profile here; the SDK reads it without an env var.
  return fs.existsSync(path.join(os.homedir(), '.config', 'anthropic'));
}

let cached: ModelStatus | null = null;

export function resolveModel(): ModelStatus {
  if (cached) return cached;
  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (process.env.ASK_MODEL === 'scripted') {
    cached = { model: scriptedModel, reason: null };
  } else if (openRouterKey) {
    cached = { model: openRouterModel(openRouterKey, process.env.OPENROUTER_MODEL?.trim() || OPENROUTER_DEFAULT_MODEL), reason: null };
  } else if (!hasCredentials()) {
    cached = {
      model: null,
      reason: `No model key yet. Paste your OpenRouter key after OPENROUTER_API_KEY= in ${ENV_FILE}, save the file, and restart the app (stop npm run dev, then run it again).`,
    };
  } else {
    const client = new Anthropic();
    cached = {
      model: { id: LIVE_MODEL, live: true, create: (params) => client.beta.messages.create(params) },
      reason: null,
    };
  }
  return cached;
}

/** Tests only. */
export function setModelForTests(m: AskModel | null, reason: string | null = null): void {
  cached = { model: m, reason };
}

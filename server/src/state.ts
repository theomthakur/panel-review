// In-memory mutable state: previews, drafts, field-ops requests, audit, ID counters.
// Everything here is cleared by POST /api/reset.

import type { AuditEntry, ChangeRequestDraft, ChangeRequestPreview, FieldOpsPreview, FieldOpsRequest } from './types';

// createdRecordId: set once the preview is confirmed; a repeat confirm returns that record.
export type PreviewRecord =
  | { kind: 'change_request'; preview: ChangeRequestPreview; createdAtRealMs: number; used: boolean; user: string; createdRecordId?: string }
  | { kind: 'field_ops'; preview: FieldOpsPreview; createdAtRealMs: number; used: boolean; user: string; createdRecordId?: string };

type Counter = 'preview' | 'ecr' | 'foc' | 'audit';

export const state = {
  previews: new Map<string, PreviewRecord>(),
  changeRequests: [] as ChangeRequestDraft[],
  fieldOpsRequests: [] as FieldOpsRequest[],
  audit: [] as AuditEntry[], // append-only, oldest first
  counters: { preview: 0, ecr: 0, foc: 0, audit: 0 } as Record<Counter, number>,
  // Simulated source syncs per scenario; part of the evidence version.
  evidenceSync: {} as Record<string, number>,
};

export function nextCounter(name: Counter): number {
  state.counters[name] += 1;
  return state.counters[name];
}

export function resetState(): void {
  state.previews.clear();
  state.changeRequests.length = 0;
  state.fieldOpsRequests.length = 0;
  state.audit.length = 0;
  for (const k of Object.keys(state.counters) as Counter[]) state.counters[k] = 0;
  for (const k of Object.keys(state.evidenceSync)) delete state.evidenceSync[k];
}

/**
 * Real wall-clock source used ONLY for preview expiry. Displayed timestamps all use the
 * fixed demo clock (config.FIXED_NOW); expiry is enforced on real elapsed time so a
 * preview left open for more than 10 minutes really does expire. Tests override this.
 */
let realNow: () => number = () => Date.now();
export function getRealNow(): number {
  return realNow();
}
export function setRealNow(fn: () => number): void {
  realNow = fn;
}

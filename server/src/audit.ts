import type { AuditEntry, SessionMode } from './types';
import { FIXED_NOW } from './config';
import { nextCounter, state } from './state';

export function audit(e: {
  user: string;
  agent: string | null;
  mode: SessionMode;
  action: string;
  target: string;
  decision: 'allowed' | 'denied';
  detail: string;
}): AuditEntry {
  const entry: AuditEntry = { id: `AUD-${String(nextCounter('audit')).padStart(4, '0')}`, at: FIXED_NOW, ...e };
  state.audit.push(entry);
  return entry;
}

export function auditLogNewestFirst(): AuditEntry[] {
  return state.audit.slice().reverse();
}

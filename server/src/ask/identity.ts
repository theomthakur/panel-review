// Simulated demo identity. There is no real sign-in: the user comes from the
// X-Demo-User header (default pm.alex). Only users in this table may ask; a real
// deployment would take identity and role from SSO instead.

import type { DemoIdentity } from '../types';

const DEMO_USERS: Record<string, { role: 'pm' }> = {
  'pm.alex': { role: 'pm' },
  'pm.sam': { role: 'pm' }, // second simulated PM, used to test "only the creator can confirm"
};

export function demoIdentity(user: string): DemoIdentity | null {
  const u = DEMO_USERS[user];
  if (!u) return null;
  return {
    user,
    role: u.role,
    simulated: true,
    label: `Simulated demo identity: ${user} (PM). No real sign-in; set by the X-Demo-User header.`,
  };
}

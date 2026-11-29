// SERVING LAYER: link coverage across every complaint's evidence chain (Analytics page).

import type { EvidenceLink, LinkCoverage, LinkStepCount, ScenarioId } from '../types';
import { getCore } from '../sources/ingest';
import { evidenceChain } from './complaints';

const STATUSES: EvidenceLink['status'][] = ['linked', 'inferred', 'missing', 'conflicting', 'changed', 'none_found'];
const broken = (s: EvidenceLink['status']) => s === 'missing' || s === 'conflicting';

export function linkCoverage(scenarioId: ScenarioId, evidenceVersion: string): LinkCoverage {
  const core = getCore(scenarioId);
  const steps = new Map<string, LinkStepCount>();
  let missingBuildLink = 0;
  let missingRevisionLink = 0;
  let inferredRevisionLink = 0;
  let missingBuildOrRevision = 0;
  let conflictingRevision = 0;
  let missingDrawingLink = 0;
  const examples = { missingBuild: [] as string[], missingRevision: [] as string[], missingDrawing: [] as string[] };
  for (const c of core.complaints) {
    const chain = evidenceChain(core, c.id)!;
    for (const l of chain.links) {
      if (!steps.has(l.step)) steps.set(l.step, { step: l.step, label: l.label, counts: Object.fromEntries(STATUSES.map((s) => [s, 0])) as LinkStepCount['counts'] });
      steps.get(l.step)!.counts[l.status]++;
    }
    const build = chain.links.find((l) => l.step === 'panel_to_build_record')!.status;
    const rev = chain.links.find((l) => l.step === 'build_to_plm_revision')!.status;
    if (broken(build)) { missingBuildLink++; if (examples.missingBuild.length < 5) examples.missingBuild.push(c.id); }
    if (broken(rev)) { missingRevisionLink++; if (examples.missingRevision.length < 5) examples.missingRevision.push(c.id); }
    if (rev === 'inferred') inferredRevisionLink++;
    if (broken(build) || broken(rev)) missingBuildOrRevision++;
    if (rev === 'conflicting') conflictingRevision++;
    // Counted on its own: the revision is still verified to the Arena release.
    const drawing = chain.links.find((l) => l.step === 'release_to_drawing')!.status;
    if (rev === 'linked' && drawing === 'missing') {
      missingDrawingLink++;
      if (examples.missingDrawing.length < 5) examples.missingDrawing.push(c.id);
    }
  }
  return {
    scenarioId,
    evidenceVersion,
    computedAt: new Date().toISOString(),
    totalComplaints: core.complaints.length,
    steps: [...steps.values()],
    missingBuildLink,
    missingRevisionLink,
    inferredRevisionLink,
    missingBuildOrRevision,
    conflictingRevision,
    missingDrawingLink,
    examples,
  };
}

// The five §5.3 checks and the decision. Pure functions over serving-view numbers.
// The model (here: the narrative template) never computes or overrides these.

import type { CheckBasis, CheckResult, ComplaintMixRow, Coverage, CrewRow, Decision, Thresholds } from '../types';

export interface CheckInputs {
  coverage: Coverage;
  crews: CrewRow[];
  complaintMix: ComplaintMixRow[];
  overallGapPoints: number;
  thresholds: Thresholds;
}

type BaseCheck = Omit<CheckResult, 'effect' | 'basis'>;

const pct = (x: number) => `${Math.round(x * 100)}%`;
const pts = (x: number) => x.toFixed(1);

export function coverageCheck({ coverage, thresholds }: CheckInputs): BaseCheck {
  const metric = coverage.verifiedShare;
  const pass = metric >= thresholds.coverageCheckpoint;
  return {
    id: 'coverage',
    label: 'Verified coverage',
    status: pass ? 'pass' : 'fail',
    summary: `${coverage.byGrade.verified} of ${coverage.totalComplaints} complaints (${pct(metric)}) are verified to an installed revision; the checkpoint is ${pct(thresholds.coverageCheckpoint)}.`,
    metric,
    threshold: thresholds.coverageCheckpoint,
    details: [
      `Verified ${coverage.byGrade.verified}, inferred ${coverage.byGrade.inferred}, modified ${coverage.byGrade.modified}, unknown ${coverage.byGrade.unknown}, conflicting ${coverage.byGrade.conflicting}.`,
      `The ${coverage.byGrade.verified} verified complaints come from ${coverage.verifiedComplaintHomes} homes.`,
      'Coverage is a checkpoint, not the decision: the remaining checks test whether the verified homes are representative.',
    ],
  };
}

export function concentrationCheck({ crews, thresholds }: CheckInputs): BaseCheck {
  let metric = 0;
  let where = '';
  const details: string[] = [];
  for (const rev of ['C', 'B'] as const) {
    for (const c of crews) {
      const share = rev === 'C' ? c.shareOfVerifiedRevC : c.shareOfVerifiedRevB;
      const cell = rev === 'C' ? c.revC : c.revB;
      details.push(`Rev ${rev}: ${c.crewName} (${c.region}) holds ${cell.verifiedHomes} verified homes, ${pct(share)} of the total.`);
      if (share > metric) {
        metric = share;
        where = `rev ${rev}, ${c.crewName} (${c.region})`;
      }
    }
  }
  const pass = metric <= thresholds.maxCrewShare;
  return {
    id: 'concentration',
    label: 'No single crew dominates',
    status: pass ? 'pass' : 'fail',
    summary: `The largest single-crew share of verified homes is ${pct(metric)} (${where}); the limit is ${pct(thresholds.maxCrewShare)}.`,
    metric,
    threshold: thresholds.maxCrewShare,
    details,
  };
}

export function overlapCheck({ crews, thresholds }: CheckInputs): BaseCheck {
  const comparable = crews.filter((c) => c.comparable);
  const metric = comparable.length;
  const pass = metric >= thresholds.minComparableCrews;
  return {
    id: 'overlap',
    label: 'Crews with both revisions',
    status: pass ? 'pass' : 'fail',
    summary: `${metric} ${metric === 1 ? 'crew has' : 'crews have'} at least ${thresholds.minHomesPerRevisionPerCrew} verified homes on both revisions; at least ${thresholds.minComparableCrews} are needed.`,
    metric,
    threshold: thresholds.minComparableCrews,
    details: crews.map(
      (c) =>
        `${c.crewName} (${c.region}): ${c.revC.verifiedHomes} rev C and ${c.revB.verifiedHomes} rev B verified homes, ${c.comparable ? 'comparable' : 'not comparable'}.`,
    ),
  };
}

/** Total variation distance between two distributions given as aligned arrays. */
export function totalVariationDistance(p: number[], q: number[]): number {
  return p.reduce((sum, pi, i) => sum + Math.abs(pi - q[i]), 0) / 2;
}

export function missingLikeVerifiedCheck({ complaintMix, thresholds }: CheckInputs): BaseCheck {
  const metric = totalVariationDistance(
    complaintMix.map((r) => r.verifiedShare),
    complaintMix.map((r) => r.unverifiedShare),
  );
  const pass = metric <= thresholds.maxMixDistance;
  return {
    id: 'missing_like_verified',
    label: 'Unverified looks like verified',
    status: pass ? 'pass' : 'fail',
    summary: `The crew mix of unverified complaints differs from the verified ones by ${metric.toFixed(2)} (total variation distance); the limit is ${thresholds.maxMixDistance.toFixed(2)}.`,
    metric,
    threshold: thresholds.maxMixDistance,
    details: complaintMix.map(
      (r) =>
        `${r.crewName}: ${r.verifiedComplaints} verified (${pct(r.verifiedShare)}), ${r.unverifiedComplaints} unverified (${pct(r.unverifiedShare)}).`,
    ),
  };
}

export function gapWithinGroupsCheck({ crews, overallGapPoints, thresholds }: CheckInputs): BaseCheck {
  const threshold = thresholds.minWithinCrewGapFraction * overallGapPoints;
  const comparable = crews.filter((c) => c.comparable && c.gapPoints !== null);
  const gaps = comparable.map((c) => c.gapPoints as number);
  const metric = gaps.length ? Math.min(...gaps) : 0;
  const pass = gaps.length > 0 && gaps.every((g) => g >= threshold && g > 0);
  const failing = comparable.filter((c) => !((c.gapPoints as number) >= threshold && (c.gapPoints as number) > 0));
  const singleBasis = comparable.length < thresholds.minComparableCrews;
  let summary: string;
  if (gaps.length === 0) summary = 'No crew has enough verified homes on both revisions to compare within a crew.';
  else if (singleBasis)
    summary = `Within the only qualifying crew (${comparable.map((c) => c.crewName).join(', ')}), the gap is ${pts(metric)} points against ${threshold.toFixed(2)} needed.`;
  else if (pass)
    summary = `In every comparable crew the rev C minus rev B gap is at least half the overall ${pts(overallGapPoints)}-point gap (smallest: ${pts(metric)} points).`;
  else
    summary = `The gap does not hold within ${failing.map((c) => `${c.crewName} (${pts(c.gapPoints as number)} points)`).join(', ')}; at least ${threshold.toFixed(2)} points are needed.`;
  return {
    id: 'gap_within_groups',
    label: 'Gap holds within crews',
    status: pass ? 'pass' : 'fail',
    summary,
    metric,
    threshold,
    details: [
      `Overall gap: ${pts(overallGapPoints)} points; required within each comparable crew: ${threshold.toFixed(2)} points and above zero.`,
      ...crews.map((c) =>
        c.comparable && c.gapPoints !== null
          ? `${c.crewName} (${c.region}): ${pct(c.revC.rate ?? 0)} vs ${pct(c.revB.rate ?? 0)}, gap ${pts(c.gapPoints)} points.`
          : `${c.crewName} (${c.region}): not comparable (too few verified homes on one revision).`,
      ),
    ],
  };
}

/** Which crews the within-crew gap rests on, and whether that is enough to stand alone. */
export function gapBasis({ crews, thresholds }: CheckInputs): CheckBasis {
  const q = crews.filter((c) => c.comparable && c.gapPoints !== null);
  const names = q.map((c) => c.crewName);
  const enough = q.length >= thresholds.minComparableCrews;
  const note =
    q.length === 0
      ? 'No crew qualifies (20+ verified homes on both revisions), so there is no within-crew comparison.'
      : enough
        ? `Based on ${q.length} qualifying crews (${names.join(', ')}).`
        : `Based on ${q.length} qualifying crew only (${names.join(', ')}). One crew can't show whether the gap holds across crews, so this check is context: it neither blocks nor supports a recommendation on its own.`;
  return { qualifyingCrews: q.length, crewNames: names, note };
}

/**
 * Effect of each check on the decision:
 * - coverage, concentration, overlap, missing_like_verified: a failure blocks on its own.
 * - gap_within_groups: a failure blocks on its own only when at least minComparableCrews
 *   crews qualify; with fewer it's context (the overlap check already blocks in that case).
 */
export function runChecks(inputs: CheckInputs): CheckResult[] {
  const basis = gapBasis(inputs);
  const base = [
    coverageCheck(inputs),
    concentrationCheck(inputs),
    overlapCheck(inputs),
    missingLikeVerifiedCheck(inputs),
    gapWithinGroupsCheck(inputs),
  ];
  return base.map((c): CheckResult => {
    const isGap = c.id === 'gap_within_groups';
    const effect =
      c.status === 'pass' ? 'none' : isGap && basis.qualifyingCrews < inputs.thresholds.minComparableCrews ? 'context' : 'blocks';
    return { ...c, effect, basis: isGap ? basis : null };
  });
}

export function decide(checks: CheckResult[], crews: CrewRow[], thresholds: Thresholds): Decision {
  const failedChecks = checks.filter((c) => c.status === 'fail').map((c) => c.id);
  const blockingChecks = checks.filter((c) => c.effect === 'blocks').map((c) => c.id);
  const contextChecks = checks.filter((c) => c.effect === 'context').map((c) => c.id);
  if (failedChecks.length === 0) {
    return { outcome: 'engineering_review_candidate', failedChecks, blockingChecks, contextChecks, nextStep: 'draft_change_request', candidateRevision: 'C', fieldOpsTarget: null };
  }
  let target: Decision['fieldOpsTarget'] = null;
  let bestRate = -1;
  for (const c of crews) {
    const verifiedHomes = c.revC.verifiedHomes + c.revB.verifiedHomes;
    const leakHomes = c.revC.leakHomes + c.revB.leakHomes;
    if (verifiedHomes < thresholds.minHomesPerRevisionPerCrew) continue;
    const rate = leakHomes / verifiedHomes;
    if (rate > bestRate) {
      bestRate = rate;
      target = { crewId: c.crewId, crewName: c.crewName, region: c.region, verifiedHomes, leakHomes };
    }
  }
  return { outcome: 'inconclusive', failedChecks, blockingChecks, contextChecks, nextStep: 'field_ops_check', candidateRevision: null, fieldOpsTarget: target };
}

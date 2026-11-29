// SERVING LAYER: the views the PM's UI and the agent both read (§4.4).
// Built only from the redacted core layer.

import { evidenceVersionOf } from './evidence';
import type {
  Actor,
  ComplaintMixRow,
  Coverage,
  CrewRow,
  Grade,
  Investigation,
  RateCell,
  Revision,
  ScenarioId,
} from '../types';
import { FIXED_NOW, QUESTION, THRESHOLDS } from '../config';
import { getCore } from '../data';
import type { CoreDataset } from '../data/core';
import { CREWS, TRACED_COMPLAINT_ID } from '../data/raw';
import { freshnessFor } from '../sources/ingest';
import { decide, runChecks } from './checks';
import { buildNarrative } from '../narrative';

const GRADES: Grade[] = ['verified', 'inferred', 'modified', 'unknown', 'conflicting'];

export function rateCell(leakHomes: number, verifiedHomes: number): RateCell {
  return { leakHomes, verifiedHomes, rate: verifiedHomes === 0 ? null : leakHomes / verifiedHomes };
}

/** Verified-home and leak-home counts per crew and revision. */
function verifiedHomeCounts(core: CoreDataset) {
  const leakHomeIds = new Set(core.complaints.filter((c) => c.grade === 'verified' && c.homeId).map((c) => c.homeId!));
  const counts = new Map<string, Record<Revision, { leak: number; verified: number }>>();
  for (const crew of CREWS) counts.set(crew.crewId, { B: { leak: 0, verified: 0 }, C: { leak: 0, verified: 0 } });
  for (const panel of core.panels.values()) {
    if (panel.grade !== 'verified' || !panel.revision) continue;
    const home = core.homes.get(panel.homeId)!;
    const cell = counts.get(home.crewId)![panel.revision];
    cell.verified++;
    if (leakHomeIds.has(panel.homeId)) cell.leak++;
  }
  return counts;
}

export function computeServing(core: CoreDataset) {
  const counts = verifiedHomeCounts(core);
  const total = { C: { leak: 0, verified: 0 }, B: { leak: 0, verified: 0 } };
  for (const c of counts.values()) {
    for (const r of ['B', 'C'] as Revision[]) {
      total[r].leak += c[r].leak;
      total[r].verified += c[r].verified;
    }
  }
  const headlineC = rateCell(total.C.leak, total.C.verified);
  const headlineB = rateCell(total.B.leak, total.B.verified);
  const overallGapPoints = ((headlineC.rate ?? 0) - (headlineB.rate ?? 0)) * 100;

  const crews: CrewRow[] = CREWS.map((crew) => {
    const c = counts.get(crew.crewId)!;
    const revC = rateCell(c.C.leak, c.C.verified);
    const revB = rateCell(c.B.leak, c.B.verified);
    return {
      crewId: crew.crewId,
      crewName: crew.crewName,
      region: crew.region,
      revC,
      revB,
      comparable:
        revC.verifiedHomes >= THRESHOLDS.minHomesPerRevisionPerCrew && revB.verifiedHomes >= THRESHOLDS.minHomesPerRevisionPerCrew,
      gapPoints: revC.rate === null || revB.rate === null ? null : (revC.rate - revB.rate) * 100,
      shareOfVerifiedRevC: total.C.verified ? revC.verifiedHomes / total.C.verified : 0,
      shareOfVerifiedRevB: total.B.verified ? revB.verifiedHomes / total.B.verified : 0,
    };
  });

  const byGrade = Object.fromEntries(GRADES.map((g) => [g, 0])) as Record<Grade, number>;
  for (const c of core.complaints) byGrade[c.grade]++;
  const totalComplaints = core.complaints.length;
  const verifiedShare = totalComplaints ? byGrade.verified / totalComplaints : 0;
  const coverage: Coverage = {
    totalComplaints,
    byGrade,
    verifiedShare,
    verifiedComplaintHomes: new Set(core.complaints.filter((c) => c.grade === 'verified').map((c) => c.homeId)).size,
    checkpoint: THRESHOLDS.coverageCheckpoint,
    passed: verifiedShare >= THRESHOLDS.coverageCheckpoint,
  };

  const totalVerified = byGrade.verified;
  const totalUnverified = totalComplaints - totalVerified;
  const complaintMix: ComplaintMixRow[] = CREWS.map((crew) => {
    const mine = core.complaints.filter((c) => c.homeId && core.homes.get(c.homeId)!.crewId === crew.crewId);
    const verifiedComplaints = mine.filter((c) => c.grade === 'verified').length;
    const unverifiedComplaints = mine.length - verifiedComplaints;
    return {
      crewId: crew.crewId,
      crewName: crew.crewName,
      verifiedComplaints,
      unverifiedComplaints,
      verifiedShare: totalVerified ? verifiedComplaints / totalVerified : 0,
      unverifiedShare: totalUnverified ? unverifiedComplaints / totalUnverified : 0,
    };
  });

  const checks = runChecks({ coverage, crews, complaintMix, overallGapPoints, thresholds: THRESHOLDS });
  const decision = decide(checks, crews, THRESHOLDS);
  return { headline: { revC: headlineC, revB: headlineB, gapPoints: overallGapPoints }, crews, coverage, complaintMix, checks, decision };
}

export function buildInvestigation(scenarioId: ScenarioId, actor: Actor): Investigation {
  const core = getCore(scenarioId);
  const s = computeServing(core);
  return {
    scenarioId,
    question: QUESTION,
    generatedAt: FIXED_NOW,
    actor,
    sources: freshnessFor(scenarioId),
    coverage: s.coverage,
    headline: s.headline,
    crews: s.crews,
    complaintMix: s.complaintMix,
    checks: s.checks,
    decision: s.decision,
    narrative: buildNarrative(core, s),
    thresholds: { ...THRESHOLDS },
    traceComplaintId: TRACED_COMPLAINT_ID,
    evidenceVersion: evidenceVersionOf(scenarioId, s),
  };
}

export type ServingResult = ReturnType<typeof computeServing>;

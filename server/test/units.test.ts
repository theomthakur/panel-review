import { describe, expect, it } from 'vitest';
import { decide, runChecks, totalVariationDistance } from '../src/serving/checks';
import { rateCell } from '../src/serving/investigation';
import { redactText } from '../src/data/core';
import { THRESHOLDS } from '../src/config';
import type { ComplaintMixRow, Coverage, CrewRow } from '../src/types';

function crew(id: string, c: [number, number], b: [number, number], totC: number, totB: number): CrewRow {
  const revC = rateCell(...c);
  const revB = rateCell(...b);
  return {
    crewId: id, crewName: id, region: 'R', revC, revB,
    comparable: revC.verifiedHomes >= 20 && revB.verifiedHomes >= 20,
    gapPoints: revC.rate === null || revB.rate === null ? null : (revC.rate - revB.rate) * 100,
    shareOfVerifiedRevC: revC.verifiedHomes / totC, shareOfVerifiedRevB: revB.verifiedHomes / totB,
  };
}

describe('pure checks', () => {
  it('TVD', () => {
    expect(totalVariationDistance([0.5, 0.5], [0.5, 0.5])).toBe(0);
    expect(totalVariationDistance([1, 0], [0, 1])).toBe(1);
  });

  it('design-doc scenario 3 (no overlap): gap check fails with no comparable crews', () => {
    const crews = [crew('crew-1', [0, 0], [4, 105], 180, 210), crew('crew-2', [0, 0], [5, 105], 180, 210), crew('crew-3', [41, 180], [0, 0], 180, 210)];
    const coverage: Coverage = { totalComplaints: 140, byGrade: { verified: 84, inferred: 22, modified: 9, unknown: 25, conflicting: 0 }, verifiedShare: 0.6, verifiedComplaintHomes: 50, checkpoint: 0.5, passed: true };
    const mix: ComplaintMixRow[] = crews.map((c) => ({ crewId: c.crewId, crewName: c.crewName, verifiedComplaints: 28, unverifiedComplaints: 18, verifiedShare: 1 / 3, unverifiedShare: 1 / 3 }));
    const checks = runChecks({ coverage, crews, complaintMix: mix, overallGapPoints: 18.49, thresholds: THRESHOLDS });
    const status = Object.fromEntries(checks.map((c) => [c.id, c.status]));
    expect(status).toEqual({ coverage: 'pass', concentration: 'fail', overlap: 'fail', missing_like_verified: 'pass', gap_within_groups: 'fail' });
    const d = decide(checks, crews, THRESHOLDS);
    expect(d.outcome).toBe('inconclusive');
    expect(d.fieldOpsTarget?.crewId).toBe('crew-3');
  });

  it('coverage below the checkpoint fails', () => {
    const coverage: Coverage = { totalComplaints: 140, byGrade: { verified: 62, inferred: 22, modified: 9, unknown: 47, conflicting: 0 }, verifiedShare: 62 / 140, verifiedComplaintHomes: 40, checkpoint: 0.5, passed: false };
    const checks = runChecks({ coverage, crews: [], complaintMix: [], overallGapPoints: 10, thresholds: THRESHOLDS });
    expect(checks[0].status).toBe('fail');
  });
});

describe('redaction', () => {
  it('strips names, phones, emails and addresses', () => {
    const out = redactText('This is Jordan Lindqvist at 412 Cedar Hollow Lane. Call (555) 012-3456 or 555-012-3456, email j.l@mail.example.test.', ['Jordan Lindqvist']);
    expect(out).toBe('This is [redacted-name] at [redacted-address]. Call [redacted-phone] or [redacted-phone], email [redacted-email].');
    expect(redactText('My name is Priya Okonkwo-Vale, the wall leaks.')).toBe('My name is [redacted-name], the wall leaks.');
  });
});

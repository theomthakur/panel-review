// Deterministic template standing in for the model's write-up (§5.3 PM text).
// Every number comes from the serving result; every [cN] marker must resolve to a
// citation whose source record exists in this scenario's dataset (citationCheck).

import type { Citation, Narrative, SourceRecord } from './types';
import type { CoreDataset } from './data/core';
import { recordKey } from './data/core';
import { TRACED_COMPLAINT_ID } from './data/raw';
import { freshnessFor } from './sources/ingest';
import type { ServingResult } from './serving/investigation';

const pct = (x: number | null) => `${Math.round((x ?? 0) * 100)}%`;

function toRef(r: SourceRecord) {
  return { sourceSystem: r.sourceSystem, sourceId: r.sourceId, url: r.url, version: r.version, fetchedAt: r.fetchedAt };
}

/** Verify every [cN] marker resolves to a citation whose source record exists in the dataset. */
export function citationCheck(paragraphs: string[], citations: Citation[], core: CoreDataset): Narrative['citationCheck'] {
  const markers = new Set<string>();
  for (const p of paragraphs) for (const m of p.matchAll(/\[(c\d+)\]/g)) markers.add(m[1]);
  const unresolved: string[] = [];
  for (const id of markers) {
    const cit = citations.find((c) => c.id === id);
    const record = cit ? core.records.get(recordKey(cit.source.sourceSystem, cit.source.sourceId)) : undefined;
    if (!cit || !record || record.url !== cit.source.url || record.version !== cit.source.version) unresolved.push(id);
  }
  return { status: unresolved.length === 0 ? 'passed' : 'failed', checked: markers.size, unresolved };
}

export function buildNarrative(core: CoreDataset, s: ServingResult): Narrative {
  const citations: Citation[] = [];
  const cite = (label: string, record: SourceRecord | undefined | null): string => {
    if (!record) return '';
    const existing = citations.find((c) => c.source.sourceSystem === record.sourceSystem && c.source.sourceId === record.sourceId);
    if (existing) return `[${existing.id}]`;
    const id = `c${citations.length + 1}`;
    citations.push({ id, label, source: toRef(record) });
    return `[${id}]`;
  };

  const { coverage: cov, headline, crews, decision, complaintMix } = s;
  const unverified = cov.totalComplaints - cov.byGrade.verified;
  const unverifiedText = `${unverified} complaints are not verified (${cov.byGrade.inferred} inferred, ${cov.byGrade.modified} modified in the field, ${cov.byGrade.unknown} unknown) and are not counted in the rates.`;
  const traced = core.complaintsById.get(TRACED_COMPLAINT_ID);
  const tracedPanel = traced?.homeId ? core.panels.get(traced.homeId) : undefined;

  const paragraphs: string[] = [];
  paragraphs.push(
    `After removing duplicates, there are ${cov.totalComplaints} wall-panel leak complaints. ${cov.byGrade.verified} (${pct(cov.verifiedShare)}) are verified to an installed revision, ${cov.byGrade.inferred} are inferred from build dates, ${cov.byGrade.modified} are modified in the field, and ${cov.byGrade.unknown} are unknown (no panel serial recorded). Verified coverage ${cov.passed ? 'passes' : 'does not pass'} the ${pct(cov.checkpoint)} checkpoint. The comparison counts homes, not complaints: ${headline.revC.leakHomes} of ${headline.revC.verifiedHomes} verified rev C homes ${cite('PLM WP-210 rev C', core.plmRecords.C)} against ${headline.revB.leakHomes} of ${headline.revB.verifiedHomes} verified rev B homes ${cite('PLM WP-210 rev B', core.plmRecords.B)}.`,
  );

  const tracedSentence = () =>
    traced && tracedPanel?.install.record && tracedPanel.build
      ? ` For example, ${traced.id} ${cite(`Complaint ${traced.id}`, traced.record)} traces to panel serial ${tracedPanel.install.serial} ${cite(`Procore install, serial ${tracedPanel.install.serial}`, tracedPanel.install.record)}, built to rev ${tracedPanel.build.revision} ${cite(`NetSuite build ${tracedPanel.build.record.sourceId}`, tracedPanel.build.record)}.`
      : '';

  if (decision.outcome === 'engineering_review_candidate') {
    paragraphs.push(
      `Leak complaints are higher in rev C homes: ${pct(headline.revC.rate)} vs ${pct(headline.revB.rate)}. The gap is about the same for all three crews, the verified homes are spread evenly across crews, and the unverified complaints look like the verified ones. Rev C is a candidate for engineering review.${tracedSentence()}`,
    );
    paragraphs.push(
      `This shows rev C is associated with more leaks, not that it causes them. Engineering should also check what else changed with rev C, such as supplier batches or factory process. ${unverifiedText}`,
    );
  } else {
    const c3 = crews.find((c) => c.crewId === decision.fieldOpsTarget?.crewId) ?? crews[crews.length - 1];
    const topShareC = Math.max(...crews.map((c) => c.shareOfVerifiedRevC));
    const others = crews.filter((c) => c.crewId !== c3.crewId);
    const othersUnverified = complaintMix.filter((m) => m.crewId !== c3.crewId).reduce((n, m) => n + m.unverifiedComplaints, 0);
    const othersNames = others.map((c) => c.crewName.replace('Crew ', '')).join(' and ');
    const revBComplaint = core.complaints.find(
      (c) => c.grade === 'verified' && c.revision === 'B' && c.homeId && core.homes.get(c.homeId)!.crewId === c3.crewId,
    );
    paragraphs.push(
      `Leak complaints are higher in rev C homes overall (${pct(headline.revC.rate)} vs ${pct(headline.revB.rate)}), but the rev C vs rev B comparison is inconclusive: ${pct(topShareC)} of verified rev C homes are ${c3.crewName} (${c3.region}), and most unverified complaints come from Crews ${othersNames} (${othersUnverified} of ${unverified}). Each of these checks blocks a recommendation on its own: ${s.checks
        .filter((c) => c.effect === 'blocks')
        .map((c) => c.label.toLowerCase())
        .join('; ')}.`,
    );
    paragraphs.push(
      `The within-crew comparison is context, not a test: only ${c3.crewName} has enough verified homes on both revisions, so it rests on one crew. Within ${c3.crewName}, leak rates are similar on both revisions (${pct(c3.revC.rate)} vs ${pct(c3.revB.rate)}; only ${c3.revB.verifiedHomes} rev B homes)${traced ? ` ${cite(`Complaint ${traced.id}`, traced.record)}` : ''}${revBComplaint ? ` ${cite(`Complaint ${revBComplaint.id}`, revBComplaint.record)}` : ''}, so the overall gap may reflect which crews installed each revision rather than rev C itself.`,
    );
    paragraphs.push(
      `Field operations should check wall-panel installation on ${c3.crewName} (${c3.region}) homes, including local conditions in that region. Recording panel serials on Crew ${othersNames} jobs would make a fair comparison possible.`,
    );
    paragraphs.push(
      `The agent is not naming rev C for engineering review. ${unverifiedText}`,
    );
  }

  const stale = freshnessFor(core.scenarioId).filter((x) => x.stale);
  if (stale.length) {
    paragraphs.push(
      stale
        .map(
          (x) =>
            `${x.label} data is as of ${x.lastSyncedAt.slice(11, 16)} UTC, behind its ${x.freshnessTargetMinutes}-minute freshness target, so field changes logged there since then are not reflected.`,
        )
        .join(' '),
    );
  }

  return { paragraphs, citations, citationCheck: citationCheck(paragraphs, citations, core), generatedBy: 'deterministic-template' };
}

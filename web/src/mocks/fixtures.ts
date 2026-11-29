// Synthetic fixtures for both scenarios, built to match app/CONTRACT.md exactly.
// Used only when VITE_USE_MOCKS=true. The default build calls the real /api.
import type {
  CheckResult,
  Citation,
  ComplaintMixRow,
  ComplaintSummary,
  Coverage,
  CrewRow,
  Decision,
  EvidenceChain,
  EvidenceLink,
  Grade,
  Investigation,
  RateCell,
  Revision,
  ScenarioId,
  ScenarioSummary,
  SourceFreshness,
  SourceRecord,
  Thresholds,
} from '../api/types';

export const NOW = '2026-11-27T15:00:00Z';
export const USER = 'pm.alex';
export const AGENT = 'agent:leak-investigator';
export const QUESTION =
  'Search our customer complaints about wall-panel leaks and tell us what we should change in the design to avoid future complaints.';

export const scenarios: ScenarioSummary[] = [
  {
    id: 'balanced-crews',
    name: 'Crews balanced',
    description: 'Verified homes are spread evenly across three crews; the rev C gap holds within every crew.',
  },
  {
    id: 'one-crew-dominates',
    name: 'One crew dominates',
    description: 'Same headline, but most verified rev C homes come from Crew 3 (South); the comparison is inconclusive.',
  },
];

const CREWS = [
  { crewId: 'crew-1', crewName: 'Crew 1', region: 'North' },
  { crewId: 'crew-2', crewName: 'Crew 2', region: 'Central' },
  { crewId: 'crew-3', crewName: 'Crew 3', region: 'South' },
] as const;

type Cells = { c: [number, number]; b: [number, number] }; // [leak, verified]

interface ScenarioSpec {
  homes: Cells[]; // per crew
  verifiedComplaints: [number, number, number];
  inferred: [number, number, number];
  modified: [number, number, number];
  unknown: [number, number, number];
}

const SPECS: Record<ScenarioId, ScenarioSpec> = {
  'balanced-crews': {
    homes: [
      { c: [14, 60], b: [3, 70] },
      { c: [13, 60], b: [3, 70] },
      { c: [14, 60], b: [3, 70] },
    ],
    verifiedComplaints: [28, 27, 29],
    inferred: [7, 7, 8],
    modified: [3, 3, 3],
    unknown: [8, 8, 9],
  },
  'one-crew-dominates': {
    homes: [
      { c: [0, 15], b: [1, 90] },
      { c: [1, 15], b: [1, 90] },
      { c: [40, 150], b: [7, 30] },
    ],
    verifiedComplaints: [2, 3, 79],
    inferred: [9, 8, 5],
    modified: [1, 1, 7],
    unknown: [10, 9, 6],
  },
};

export const thresholds: Thresholds = {
  coverageCheckpoint: 0.5,
  maxCrewShare: 0.5,
  minHomesPerRevisionPerCrew: 20,
  minComparableCrews: 2,
  maxMixDistance: 0.2,
  minWithinCrewGapFraction: 0.5,
};

const sources: SourceFreshness[] = [
  { sourceSystem: 'complaints', label: 'Complaints system', lastSyncedAt: '2026-11-27T14:40:00Z', freshnessTargetMinutes: 60, stale: false },
  { sourceSystem: 'procore', label: 'Procore', lastSyncedAt: '2026-11-27T14:45:00Z', freshnessTargetMinutes: 60, stale: false },
  { sourceSystem: 'netsuite', label: 'NetSuite', lastSyncedAt: '2026-11-27T14:30:00Z', freshnessTargetMinutes: 60, stale: false },
  { sourceSystem: 'plm', label: 'Arena PLM', lastSyncedAt: '2026-11-27T14:20:00Z', freshnessTargetMinutes: 60, stale: false },
  { sourceSystem: 'pdm', label: 'SolidWorks PDM', lastSyncedAt: '2026-11-27T14:25:00Z', freshnessTargetMinutes: 60, stale: false },
  { sourceSystem: 'sheets', label: 'Field-issue Sheet', lastSyncedAt: '2026-11-27T12:10:00Z', freshnessTargetMinutes: 60, stale: true },
];

const cell = (leakHomes: number, verifiedHomes: number): RateCell => ({
  leakHomes,
  verifiedHomes,
  rate: verifiedHomes === 0 ? null : leakHomes / verifiedHomes,
});

// ---------------------------------------------------------------------------
// Complaints
// ---------------------------------------------------------------------------

interface InternalComplaint extends ComplaintSummary {
  serial: string | null;
  buildId: string | null;
  sheetRow: number;
}

const TEXTS: Record<Grade, string[]> = {
  verified: [
    'Water coming through the wall panel joint behind the tub after showers.',
    'Damp patch on the hallway side of the bathroom wall panel.',
    'Leak at the base of the shower wall, flooring is lifting.',
    'Paint bubbling on the wet-area wall panel, feels soft to touch.',
  ],
  inferred: [
    'Moisture on bathroom wall panel, getting worse each week.',
    'Wall next to the shower is wet at the bottom edge.',
  ],
  modified: [
    'Leak came back after the membrane repair on the shower wall.',
    'Water still getting through the wall panel after the field fix.',
  ],
  unknown: [
    'Wall is leaking in the bathroom, please send someone. Email [redacted-email].',
    'Wet wall in the en-suite, smells musty.',
  ],
  conflicting: ['Conflicting records for this wall panel.'],
};

function dateFor(i: number): string {
  const day = 1 + (i % 28);
  const month = 1 + Math.floor(i / 28) % 10; // Jan..Oct 2026
  return `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T${String(8 + (i % 9)).padStart(2, '0')}:15:00Z`;
}

function buildComplaints(id: ScenarioId): InternalComplaint[] {
  const spec = SPECS[id];
  const raw: Omit<InternalComplaint, 'id' | 'receivedAt' | 'textRedacted'>[] = [];
  let homeSeq = id === 'balanced-crews' ? 1 : 501;
  let serialSeq = id === 'balanced-crews' ? 7001 : 7501;
  let buildSeq = id === 'balanced-crews' ? 10001 : 10501;
  let sheetRow = 2;

  CREWS.forEach((crew, ci) => {
    const h = spec.homes[ci];
    const leakHomes: Revision[] = [
      ...Array<Revision>(h.c[0]).fill('C'),
      ...Array<Revision>(h.b[0]).fill('B'),
    ];
    const seconds = spec.verifiedComplaints[ci] - leakHomes.length;
    leakHomes.forEach((rev, hi) => {
      const homeId = `H-${String(homeSeq++).padStart(4, '0')}`;
      const serial = `P-${serialSeq++}`;
      const buildId = `WO-${buildSeq++}`;
      const n = hi < seconds ? 2 : 1;
      for (let k = 0; k < n; k++) {
        raw.push({
          category: 'wall_panel_leak',
          grade: 'verified',
          homeId,
          crewId: crew.crewId,
          crewName: crew.crewName,
          region: crew.region,
          revision: rev,
          serial,
          buildId,
          sheetRow: sheetRow++,
        });
      }
    });
    const unverified: [Grade, number][] = [
      ['inferred', spec.inferred[ci]],
      ['modified', spec.modified[ci]],
      ['unknown', spec.unknown[ci]],
    ];
    for (const [grade, count] of unverified) {
      for (let k = 0; k < count; k++) {
        const homeId = `H-${String(homeSeq++).padStart(4, '0')}`;
        const revision: Revision | null = grade === 'unknown' ? null : k % 2 === 0 ? 'C' : 'B';
        raw.push({
          category: 'wall_panel_leak',
          grade,
          homeId,
          crewId: crew.crewId,
          crewName: crew.crewName,
          region: crew.region,
          revision,
          serial: grade === 'modified' ? `P-${serialSeq++}` : null,
          buildId: grade === 'modified' ? `WO-${buildSeq++}` : null,
          sheetRow: sheetRow++,
        });
      }
    }
  });

  // Deterministic interleave so the list isn't grouped by crew/grade.
  const order = raw.map((_, i) => i).sort((a, b) => ((a * 37) % 140) - ((b * 37) % 140) || a - b);
  const ordered = order.map((i) => raw[i]);

  // CMP-48213 = index 106 (ids step by 2). Ensure it is a verified rev C crew-3 complaint.
  const TARGET = 106;
  const isTarget = (c: (typeof ordered)[number]) => c.grade === 'verified' && c.revision === 'C' && c.crewId === 'crew-3';
  if (!isTarget(ordered[TARGET])) {
    const j = ordered.findIndex(isTarget);
    [ordered[TARGET], ordered[j]] = [ordered[j], ordered[TARGET]];
  }

  return ordered.map((c, i) => {
    const cid = `CMP-${48001 + i * 2}`;
    const pool = TEXTS[c.grade];
    return {
      ...c,
      id: cid,
      receivedAt: dateFor(i),
      textRedacted:
        cid === 'CMP-48213'
          ? 'Water stain spreading on the bathroom wall, near the shower. Call me at [redacted-phone].'
          : pool[i % pool.length],
    };
  });
}

export const complaintsByScenario: Record<ScenarioId, InternalComplaint[]> = {
  'balanced-crews': buildComplaints('balanced-crews'),
  'one-crew-dominates': buildComplaints('one-crew-dominates'),
};

export function toSummary(c: InternalComplaint): ComplaintSummary {
  const { serial: _s, buildId: _b, sheetRow: _r, ...rest } = c;
  void _s; void _b; void _r;
  return rest;
}

// ---------------------------------------------------------------------------
// Evidence
// ---------------------------------------------------------------------------

const rec = (
  sourceSystem: SourceRecord['sourceSystem'],
  sourceId: string,
  url: string,
  version: string,
  summary: string,
): SourceRecord => {
  const fetched = sources.find((s) => s.sourceSystem === sourceSystem)!.lastSyncedAt;
  return { sourceSystem, sourceId, url, version, fetchedAt: fetched, summary };
};

export function buildEvidence(c: InternalComplaint): EvidenceChain {
  const complaintRec = rec('complaints', c.id, `https://complaints.example.test/cases/${c.id}`, 'v2', `Wall-panel leak complaint received ${c.receivedAt.slice(0, 10)}; text redacted.`);
  const contract = `CT-${c.homeId?.slice(2)}`;
  const install = c.serial
    ? rec('procore', `INST-${c.serial}`, `https://procore.example.test/projects/${c.homeId}/installs/${c.serial}`, 'v1', `Install of WP-210 serial ${c.serial} by ${c.crewName} (${c.region}) on 2025-${String(3 + (c.sheetRow % 9)).padStart(2, '0')}-14.`)
    : null;
  const build = c.buildId
    ? rec('netsuite', c.buildId, `https://netsuite.example.test/builds/${c.buildId}`, 'v1', `Build record ${c.buildId}: BOM rev ${c.revision} consumed for serial ${c.serial}.`)
    : null;
  const plm = c.revision
    ? rec('plm', `PLM-WP-210-${c.revision}`, `https://arena.example.test/items/WP-210/revisions/${c.revision}`, c.revision === 'C' ? 'v3' : 'v2', `WP-210 rev ${c.revision} (wet-area wall panel).`)
    : null;
  const drawing = c.revision
    ? rec('pdm', `WP-210.SLDDRW@${c.revision === 'C' ? 7 : 4}`, `https://pdm.example.test/vault/WP-210/WP-210.SLDDRW?version=${c.revision === 'C' ? 7 : 4}`, 'v1', `SolidWorks PDM drawing WP-210.SLDDRW (sample metadata).`)
    : null;
  const sheet = rec('sheets', `ROW-${c.sheetRow}`, `https://sheets.example.test/field-issues#${c.sheetRow}`, 'v5', `Field-issue Sheet checked for ${c.homeId}.`);

  const link = (step: EvidenceLink['step'], label: string, status: EvidenceLink['status'], method: string, note: string, records: (SourceRecord | null)[]): EvidenceLink => ({
    step, label, status, method, note, owner: null,
    records: records.filter((r): r is SourceRecord => r !== null).map((r) => ({ ...r, proves: `Mock record from ${r.sourceSystem}.` })),
  });
  const L = {
    c2h: 'Complaint → home',
    h2p: 'Home → installed panel',
    p2b: 'Panel → build record',
    b2r: 'Build → PLM revision',
    r2d: 'Released design → drawing (SolidWorks PDM)',
    fc: 'Field changes after install',
  };

  let links: EvidenceLink[];
  let gradeReason: string;
  switch (c.grade) {
    case 'verified':
      gradeReason = `Every link resolves to a source record: serial ${c.serial} was installed in ${c.homeId}, built on ${c.buildId} with BOM rev ${c.revision}, and no field change was found.`;
      links = [
        link('complaint_to_home', L.c2h, 'linked', 'Contract ID match', `Complaint carries contract ${contract} for ${c.homeId}.`, [complaintRec]),
        link('home_to_installed_panel', L.h2p, 'linked', 'Procore install record', `Serial ${c.serial} installed by ${c.crewName} (${c.region}).`, [install]),
        link('panel_to_build_record', L.p2b, 'linked', 'NetSuite build record', `Build ${c.buildId} consumed BOM rev ${c.revision}.`, [build]),
        link('build_to_plm_revision', L.b2r, 'linked', 'NetSuite ↔ PLM xref mapping', `NetSuite rev ${c.revision} maps to PLM-WP-210-${c.revision}.`, [plm]),
        link('release_to_drawing', L.r2d, drawing ? 'linked' : 'missing', 'SolidWorks PDM release link', drawing ? 'Drawing linked to the Arena release.' : 'No revision, so no drawing.', [drawing]),
        link('field_changes_after_install', L.fc, 'none_found', 'Procore change events + Field-issue Sheet', 'No field change recorded in Procore or the Sheet. The Sheet is stale (data as of 12:10Z).', [sheet]),
      ];
      break;
    case 'inferred':
      gradeReason = `No panel serial was recorded at installation, so rev ${c.revision} is inferred from PLM effectivity at the build date. That is design intent, not proof of what was installed.`;
      links = [
        link('complaint_to_home', L.c2h, 'linked', 'Contract ID match', `Complaint carries contract ${contract} for ${c.homeId}.`, [complaintRec]),
        link('home_to_installed_panel', L.h2p, 'missing', 'Procore install record', 'No panel serial recorded at installation.', []),
        link('panel_to_build_record', L.p2b, 'missing', 'NetSuite build record', 'Cannot find a build record without a serial.', []),
        link('build_to_plm_revision', L.b2r, 'inferred', 'PLM effectivity at build date', `Rev ${c.revision} was effective at the home's build date (intent, not proof).`, [plm]),
        link('release_to_drawing', L.r2d, drawing ? 'linked' : 'missing', 'SolidWorks PDM release link', drawing ? 'Drawing linked to the Arena release.' : 'No revision, so no drawing.', [drawing]),
        link('field_changes_after_install', L.fc, 'none_found', 'Procore change events + Field-issue Sheet', 'No field change recorded.', [sheet]),
      ];
      break;
    case 'modified':
      gradeReason = `The as-built revision is rev ${c.revision}, but the panel was changed in the field after installation, so the installed state no longer matches a PLM revision.`;
      links = [
        link('complaint_to_home', L.c2h, 'linked', 'Contract ID match', `Complaint carries contract ${contract} for ${c.homeId}.`, [complaintRec]),
        link('home_to_installed_panel', L.h2p, 'linked', 'Procore install record', `Serial ${c.serial} installed by ${c.crewName} (${c.region}).`, [install]),
        link('panel_to_build_record', L.p2b, 'linked', 'NetSuite build record', `Build ${c.buildId} consumed BOM rev ${c.revision}.`, [build]),
        link('build_to_plm_revision', L.b2r, 'linked', 'NetSuite ↔ PLM xref mapping', `NetSuite rev ${c.revision} maps to PLM-WP-210-${c.revision}.`, [plm]),
        link('release_to_drawing', L.r2d, drawing ? 'linked' : 'missing', 'SolidWorks PDM release link', drawing ? 'Drawing linked to the Arena release.' : 'No revision, so no drawing.', [drawing]),
        link('field_changes_after_install', L.fc, 'changed', 'Procore change events', 'Procore change event: membrane replaced after installation.', [
          rec('procore', `CE-${c.serial}`, `https://procore.example.test/projects/${c.homeId}/installs/${c.serial}`, 'v2', 'Change event: shower-wall membrane replaced.'),
        ]),
      ];
      break;
    default:
      gradeReason = 'The complaint matches a home by address, but no panel serial was recorded, so the installed revision is unknown.';
      links = [
        link('complaint_to_home', L.c2h, 'linked', 'Address match', `Complaint address matches ${c.homeId}.`, [complaintRec]),
        link('home_to_installed_panel', L.h2p, 'missing', 'Procore install record', 'No panel serial recorded at installation.', []),
        link('panel_to_build_record', L.p2b, 'missing', 'NetSuite build record', 'No serial, so no build record.', []),
        link('build_to_plm_revision', L.b2r, 'missing', 'NetSuite ↔ PLM xref mapping', 'No build record to map.', []),
        link('release_to_drawing', L.r2d, drawing ? 'linked' : 'missing', 'SolidWorks PDM release link', drawing ? 'Drawing linked to the Arena release.' : 'No revision, so no drawing.', [drawing]),
        link('field_changes_after_install', L.fc, 'none_found', 'Procore change events + Field-issue Sheet', 'No field change recorded.', [sheet]),
      ];
  }
  return {
    complaint: { ...toSummary(c), customer: '[restricted]' },
    grade: c.grade,
    gradeReason,
    trace: c.grade === 'verified'
      ? { status: 'verified', summary: 'Mock: every link agrees.', owner: null }
      : { status: c.grade === 'modified' ? 'modified' : 'incomplete', summary: 'Mock: the trace is not complete.', owner: null },
    links,
  };
}

// ---------------------------------------------------------------------------
// Investigation
// ---------------------------------------------------------------------------

const pct0 = (x: number) => `${Math.round(x * 100)}%`;

function buildInvestigation(id: ScenarioId): Investigation {
  const spec = SPECS[id];
  const complaints = complaintsByScenario[id];

  const totC = spec.homes.reduce((s, h) => s + h.c[1], 0);
  const totB = spec.homes.reduce((s, h) => s + h.b[1], 0);
  const leakC = spec.homes.reduce((s, h) => s + h.c[0], 0);
  const leakB = spec.homes.reduce((s, h) => s + h.b[0], 0);
  const headline = { revC: cell(leakC, totC), revB: cell(leakB, totB), gapPoints: (leakC / totC - leakB / totB) * 100 };

  const crews: CrewRow[] = CREWS.map((cr, i) => {
    const h = spec.homes[i];
    const revC = cell(h.c[0], h.c[1]);
    const revB = cell(h.b[0], h.b[1]);
    return {
      ...cr,
      revC,
      revB,
      comparable: h.c[1] >= thresholds.minHomesPerRevisionPerCrew && h.b[1] >= thresholds.minHomesPerRevisionPerCrew,
      gapPoints: revC.rate !== null && revB.rate !== null ? (revC.rate - revB.rate) * 100 : null,
      shareOfVerifiedRevC: h.c[1] / totC,
      shareOfVerifiedRevB: h.b[1] / totB,
    };
  });

  const byGrade: Record<Grade, number> = { verified: 0, inferred: 0, modified: 0, unknown: 0, conflicting: 0 };
  complaints.forEach((c) => byGrade[c.grade]++);
  const verifiedShare = byGrade.verified / complaints.length;
  const coverage: Coverage = {
    totalComplaints: complaints.length,
    byGrade,
    verifiedShare,
    verifiedComplaintHomes: leakC + leakB,
    checkpoint: thresholds.coverageCheckpoint,
    passed: verifiedShare >= thresholds.coverageCheckpoint,
  };

  const totalUnverified = complaints.length - byGrade.verified;
  const complaintMix: ComplaintMixRow[] = CREWS.map((cr) => {
    const v = complaints.filter((c) => c.crewId === cr.crewId && c.grade === 'verified').length;
    const u = complaints.filter((c) => c.crewId === cr.crewId && c.grade !== 'verified').length;
    return { ...cr, verifiedComplaints: v, unverifiedComplaints: u, verifiedShare: v / byGrade.verified, unverifiedShare: u / totalUnverified };
  }).map(({ region: _r, ...rest }) => { void _r; return rest; });

  const concentration = Math.max(...crews.flatMap((c) => [c.shareOfVerifiedRevC, c.shareOfVerifiedRevB]));
  const topCrew = crews.reduce((a, b) => (Math.max(b.shareOfVerifiedRevC, b.shareOfVerifiedRevB) > Math.max(a.shareOfVerifiedRevC, a.shareOfVerifiedRevB) ? b : a));
  const comparable = crews.filter((c) => c.comparable);
  const tvd = 0.5 * complaintMix.reduce((s, m) => s + Math.abs(m.verifiedShare - m.unverifiedShare), 0);
  const gapThreshold = thresholds.minWithinCrewGapFraction * headline.gapPoints;
  const failingGap = comparable.filter((c) => (c.gapPoints ?? 0) < gapThreshold || (c.gapPoints ?? 0) <= 0);
  const minGap = comparable.length ? Math.min(...comparable.map((c) => c.gapPoints ?? 0)) : 0;
  const gapPass = comparable.length > 0 && failingGap.length === 0;

  const baseChecks: Omit<CheckResult, 'effect' | 'basis'>[] = [
    {
      id: 'coverage',
      label: 'Coverage checkpoint',
      status: coverage.passed ? 'pass' : 'fail',
      summary: `${byGrade.verified} of ${complaints.length} complaints (${pct0(verifiedShare)}) are verified to an installed revision; the 50% checkpoint is met, so the comparison is worth checking further.`,
      metric: verifiedShare,
      threshold: thresholds.coverageCheckpoint,
      details: [
        `Verified ${byGrade.verified}, inferred ${byGrade.inferred}, modified ${byGrade.modified}, unknown ${byGrade.unknown}, conflicting ${byGrade.conflicting}.`,
        'Passing the checkpoint does not mean the comparison can be trusted; checks 2 to 5 decide that.',
      ],
    },
    {
      id: 'concentration',
      label: 'Concentration',
      status: concentration <= thresholds.maxCrewShare ? 'pass' : 'fail',
      summary:
        concentration <= thresholds.maxCrewShare
          ? `No crew accounts for more than half of either revision's verified homes (largest share ${pct0(concentration)}).`
          : `${topCrew.crewName} (${topCrew.region}) accounts for ${pct0(concentration)} of the verified rev C homes.`,
      metric: concentration,
      threshold: thresholds.maxCrewShare,
      details: crews.map((c) => `${c.crewName} (${c.region}): ${pct0(c.shareOfVerifiedRevC)} of rev C, ${pct0(c.shareOfVerifiedRevB)} of rev B verified homes.`),
    },
    {
      id: 'overlap',
      label: 'Overlap',
      status: comparable.length >= thresholds.minComparableCrews ? 'pass' : 'fail',
      summary:
        comparable.length >= thresholds.minComparableCrews
          ? `${comparable.length} crews have at least 20 verified homes on both revisions.`
          : `Only ${comparable.length} crew (${comparable.map((c) => c.crewName).join(', ')}) has at least 20 verified homes on both revisions.`,
      metric: comparable.length,
      threshold: thresholds.minComparableCrews,
      details: crews.map((c) => `${c.crewName}: ${c.revC.verifiedHomes} rev C, ${c.revB.verifiedHomes} rev B verified homes, ${c.comparable ? 'comparable' : 'not comparable'}.`),
    },
    {
      id: 'missing_like_verified',
      label: 'Missing looks like verified',
      status: tvd <= thresholds.maxMixDistance ? 'pass' : 'fail',
      summary:
        tvd <= thresholds.maxMixDistance
          ? `Unverified complaints have a similar crew mix to verified ones (distance ${tvd.toFixed(2)}).`
          : `Most unverified complaints come from Crews 1 and 2, while verified ones come mostly from Crew 3 (distance ${tvd.toFixed(2)}).`,
      metric: tvd,
      threshold: thresholds.maxMixDistance,
      details: complaintMix.map((m) => `${m.crewName}: ${pct0(m.verifiedShare)} of verified, ${pct0(m.unverifiedShare)} of unverified complaints.`),
    },
    {
      id: 'gap_within_groups',
      label: 'Gap holds within crews',
      status: gapPass ? 'pass' : 'fail',
      summary: gapPass
        ? `The rev C gap holds within every comparable crew (smallest ${minGap.toFixed(1)} points vs ${gapThreshold.toFixed(2)} required).`
        : `Within ${failingGap.map((c) => c.crewName).join(', ')} the gap is only ${minGap.toFixed(1)} points vs ${gapThreshold.toFixed(2)} required.`,
      metric: minGap,
      threshold: gapThreshold,
      details: [
        `Overall gap ${headline.gapPoints.toFixed(2)} points; each comparable crew needs at least ${gapThreshold.toFixed(2)}.`,
        ...comparable.map((c) => `${c.crewName}: ${(c.gapPoints ?? 0).toFixed(1)} points.`),
      ],
    },
  ];

  // Same effect rule as the server: the within-crew gap only blocks on its own with 2+ qualifying crews.
  const thinBasis = comparable.length < thresholds.minComparableCrews;
  const names = comparable.map((c) => c.crewName);
  const gapBasis = {
    qualifyingCrews: comparable.length,
    crewNames: names,
    note: thinBasis
      ? `Based on ${comparable.length} qualifying crew only (${names.join(', ')}). One crew can't show whether the gap holds across crews, so this check is context: it neither blocks nor supports a recommendation on its own.`
      : `Based on ${comparable.length} qualifying crews (${names.join(', ')}).`,
  };
  const checks: CheckResult[] = baseChecks.map((c) => ({
    ...c,
    effect: c.status === 'pass' ? 'none' : c.id === 'gap_within_groups' && thinBasis ? 'context' : 'blocks',
    basis: c.id === 'gap_within_groups' ? gapBasis : null,
  }));
  const failedChecks = checks.filter((c) => c.status === 'fail').map((c) => c.id);
  const blockingChecks = checks.filter((c) => c.effect === 'blocks').map((c) => c.id);
  const contextChecks = checks.filter((c) => c.effect === 'context').map((c) => c.id);
  const allPass = failedChecks.length === 0;
  const target = (() => {
    const candidates = CREWS.map((cr, i) => {
      const h = spec.homes[i];
      return { ...cr, verifiedHomes: h.c[1] + h.b[1], leakHomes: h.c[0] + h.b[0] };
    }).filter((c) => c.verifiedHomes >= 20);
    return candidates.reduce((a, b) => (b.leakHomes / b.verifiedHomes > a.leakHomes / a.verifiedHomes ? b : a));
  })();
  const decision: Decision = allPass
    ? { outcome: 'engineering_review_candidate', failedChecks, blockingChecks, contextChecks, nextStep: 'draft_change_request', candidateRevision: 'C', fieldOpsTarget: null }
    : { outcome: 'inconclusive', failedChecks, blockingChecks, contextChecks, nextStep: 'field_ops_check', candidateRevision: null, fieldOpsTarget: target };

  const verifiedC3 = complaints.find((c) => c.id === 'CMP-48213')!;
  const citations: Citation[] = [
    { id: 'c1', label: 'Complaint CMP-48213', source: strip(buildEvidence(verifiedC3).links[0].records[0]) },
    { id: 'c2', label: `Procore install ${verifiedC3.serial}`, source: strip(buildEvidence(verifiedC3).links[1].records[0]) },
    { id: 'c3', label: `NetSuite build ${verifiedC3.buildId}`, source: strip(buildEvidence(verifiedC3).links[2].records[0]) },
    { id: 'c4', label: 'PLM WP-210 rev C', source: strip(rec('plm', 'PLM-WP-210-C', 'https://plm.example.test/items/WP-210/rev/C', 'v3', '')) },
    { id: 'c5', label: 'PLM WP-210 rev B', source: strip(rec('plm', 'PLM-WP-210-B', 'https://plm.example.test/items/WP-210/rev/B', 'v2', '')) },
  ];

  const paragraphs = allPass
    ? [
        'Leak complaints are higher in rev C homes: 23% vs 4% [c4][c5]. The gap is about the same for all three crews, the verified homes are spread evenly across crews, and the unverified complaints look like the verified ones [c1][c2]. Rev C is a candidate for engineering review.',
        'This shows rev C is associated with more leaks, not that it causes them. Engineering should also check what else changed with rev C, such as supplier batches or factory process [c3]. 56 complaints have no verified revision.',
      ]
    : [
        'Leak complaints are higher in rev C homes overall (23% vs 4%) [c4][c5], but this comparison is inconclusive. 83% of the verified rev C homes were installed by Crew 3 (South) [c2]. Most of the unverified complaints come from Crews 1 and 2.',
        'Within Crew 3, leak rates are similar on both revisions: 27% on rev C and 23% on rev B (only 30 rev B homes, a small group) [c1][c3]. So the overall gap may reflect which crews installed each revision rather than rev C itself.',
        'Field operations should check wall-panel installation on Crew 3 (South) homes, including local conditions in that region. Recording panel serials on Crew 1 and 2 jobs would make a fair revision comparison possible.',
        "I'm not naming rev C for engineering review.",
      ];
  const markers = new Set(paragraphs.join(' ').match(/\[c\d+\]/g) ?? []);
  const unresolved = [...markers].map((m) => m.slice(1, -1)).filter((m) => !citations.some((c) => c.id === m));

  return {
    evidenceVersion: 'ev-mock',
    traceComplaintId: 'CMP-48213',
    scenarioId: id,
    question: QUESTION,
    generatedAt: NOW,
    actor: { user: USER, agent: AGENT, mode: 'read_only_investigation' },
    sources,
    coverage,
    headline,
    crews,
    complaintMix,
    checks,
    decision,
    narrative: {
      paragraphs,
      citations,
      citationCheck: { status: unresolved.length ? 'failed' : 'passed', checked: markers.size, unresolved },
      generatedBy: 'deterministic-template',
    },
    thresholds,
  };
}

function strip(r: SourceRecord) {
  const { summary: _s, ...ref } = r;
  void _s;
  return ref;
}

export const investigations: Record<ScenarioId, Investigation> = {
  'balanced-crews': buildInvestigation('balanced-crews'),
  'one-crew-dominates': buildInvestigation('one-crew-dominates'),
};

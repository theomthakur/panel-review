// RAW LAYER (stands in for the MDL's `raw_*` staging schemas).
//
// Deterministic synthetic generator producing records shaped like each source
// system's payload. Raw complaint records carry customer PII (fake names,
// phones, emails, service addresses) exactly as a source would send it. Nothing
// outside src/data/ may import the raw types or read these records; the core
// layer (core.ts) is the only reader, and it redacts on the way in.

import type { Revision, ScenarioId, SourceSystem } from '../types';
import { PANEL_ITEM } from '../config';

// ---------------------------------------------------------------------------
// Scenario specs (must match app/CONTRACT.md exactly)
// ---------------------------------------------------------------------------

export interface CrewSpec {
  crewId: string;
  crewName: string;
  region: string;
}

export const CREWS: CrewSpec[] = [
  { crewId: 'crew-1', crewName: 'Crew 1', region: 'North' },
  { crewId: 'crew-2', crewName: 'Crew 2', region: 'Central' },
  { crewId: 'crew-3', crewName: 'Crew 3', region: 'South' },
];

type LeakOfVerified = [leak: number, verified: number];

export interface ScenarioSpec {
  id: ScenarioId;
  name: string;
  description: string;
  seed: number;
  verifiedHomes: Record<string, { C: LeakOfVerified; B: LeakOfVerified }>;
  verifiedComplaints: Record<string, number>;
  unverified: Record<string, { inferred: number; modified: number; unknown: number }>;
}

export const SCENARIO_SPECS: ScenarioSpec[] = [
  {
    id: 'balanced-crews',
    name: 'Crews balanced',
    description:
      'Verified homes are spread evenly across three crews for both revisions, and the rev C gap holds within every crew.',
    seed: 4821,
    verifiedHomes: {
      'crew-1': { C: [14, 60], B: [3, 70] },
      'crew-2': { C: [13, 60], B: [3, 70] },
      'crew-3': { C: [14, 60], B: [3, 70] },
    },
    verifiedComplaints: { 'crew-1': 28, 'crew-2': 27, 'crew-3': 29 },
    unverified: {
      'crew-1': { inferred: 7, modified: 3, unknown: 8 },
      'crew-2': { inferred: 7, modified: 3, unknown: 8 },
      'crew-3': { inferred: 8, modified: 3, unknown: 9 },
    },
  },
  {
    id: 'one-crew-dominates',
    name: 'One crew dominates',
    description:
      'Most verified rev C homes come from Crew 3 (South); within Crew 3 both revisions leak at similar rates.',
    seed: 9137,
    verifiedHomes: {
      'crew-1': { C: [0, 15], B: [1, 90] },
      'crew-2': { C: [1, 15], B: [1, 90] },
      'crew-3': { C: [40, 150], B: [7, 30] },
    },
    verifiedComplaints: { 'crew-1': 2, 'crew-2': 3, 'crew-3': 79 },
    unverified: {
      'crew-1': { inferred: 9, modified: 1, unknown: 10 },
      'crew-2': { inferred: 8, modified: 1, unknown: 9 },
      'crew-3': { inferred: 5, modified: 7, unknown: 6 },
    },
  },
];

/** The complaint the design doc traces end to end (§4.3). */
export const TRACED_COMPLAINT_ID = 'CMP-48213';
export const TRACED_SERIAL = 'P-7731';
const TRACED_RAW_TEXT = 'Water stain spreading on the bathroom wall, near the shower. Call me at {phone}.';

// ---------------------------------------------------------------------------
// Source-shaped raw record types
// ---------------------------------------------------------------------------

export interface RawComplaint {
  caseId: string;
  receivedAt: string;
  channel: 'phone' | 'email' | 'web';
  category: 'wall_panel_leak' | 'door_adjustment' | 'hvac_noise' | 'window_condensation' | 'paint_finish';
  // PII, raw layer only:
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  serviceAddress: string;
  contractId: string | null;
  body: string;
  version: number;
}

export interface RawProcoreProject {
  projectId: string; // == homeId, "H-0001"
  contractId: string;
  lotAddress: string; // PII (customer address), raw only
  crewId: string;
  buildDate: string | null; // factory build date of the home's panels; null when not recorded
  version: number;
}

export interface RawProcoreInstall {
  installId: string; // "INS-0001"
  projectId: string;
  item: string;
  serial: string | null; // null = no serial recorded at installation
  location: string;
  crewId: string;
  installedAt: string;
  version: number;
}

export interface RawProcoreChangeEvent {
  changeEventId: string; // "CE-3001"
  projectId: string;
  serial: string;
  createdAt: string;
  description: string;
  altersPanelConfiguration: boolean;
  version: number;
}

export interface RawNetsuiteBuild {
  buildId: string; // "WO-10001"
  serial: string;
  item: string;
  bomRevision: Revision;
  builtAt: string;
  version: number;
}

// ---- Arena PLM (mock): released item revisions with their parts list, and change orders ----
export interface RawBomLine {
  line: number;
  partNumber: string;
  description: string;
  qty: number;
}

export interface RawPlmRevision {
  recordId: string; // "PLM-WP-210-C"
  item: string;
  revision: Revision;
  status: 'released';
  effectiveFrom: string;
  effectiveTo: string | null;
  changeOrder: string; // the Arena ECO that released this revision, e.g. "ECO-0412"
  bom: RawBomLine[]; // the released parts list
  version: number;
}

export interface RawPlmChange {
  ecoId: string; // "ECO-0412"
  item: string;
  fromRevision: string;
  toRevision: Revision;
  status: 'released';
  releasedAt: string; // date
  reason: string;
  approvedBy: string[]; // roles, not people
  version: number;
}

// ---- SolidWorks PDM (mock): drawing file versions and the version linked to each Arena release ----
// Sample metadata only: no CAD files. Checksums are made-up sample values.
export interface RawPdmFile {
  fileId: string; // "WP-210.SLDDRW@7"
  fileName: string; // "WP-210.SLDDRW"
  fileVersion: number;
  revisionLabel: string; // revision label in the title block
  state: 'Released' | 'Obsolete' | 'Work in progress';
  checkedInAt: string;
  checksum: string; // sample value
  version: number;
}

export interface RawPdmLink {
  linkId: string; // "LINK-WP-210-C"
  arenaRecordId: string; // "PLM-WP-210-C"
  changeOrder: string; // "ECO-0412"
  fileId: string; // "WP-210.SLDDRW@7"
  linkedAt: string;
  version: number;
}

export interface RawSheetRow {
  row: number;
  projectId: string;
  serial: string | null;
  loggedAt: string;
  note: string;
  version: number;
}

export interface RawXref {
  netsuiteItem: string;
  netsuiteRevision: Revision;
  plmRecordId: string;
}

export interface RawDataset {
  scenarioId: ScenarioId;
  complaints: RawComplaint[];
  procoreProjects: RawProcoreProject[];
  procoreInstalls: RawProcoreInstall[];
  procoreChangeEvents: RawProcoreChangeEvent[];
  netsuiteBuilds: RawNetsuiteBuild[];
  plmRevisions: RawPlmRevision[];
  plmChanges: RawPlmChange[];
  pdmFiles: RawPdmFile[];
  pdmLinks: RawPdmLink[];
  sheetRows: RawSheetRow[];
  xref: RawXref[];
  asOf?: Partial<Record<SourceSystem, string>>; // per source, when its data was current (set by ingestion)
}

// ---------------------------------------------------------------------------
// Deterministic helpers
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rnd: () => number): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const DAY = 86_400_000;
function dateOnly(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
function isoMs(ms: number): string {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}
function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

const FIRST_NAMES = ['Jordan', 'Priya', 'Mateo', 'Hannah', 'Kwame', 'Lucia', 'Dmitri', 'Aiko', 'Farah', 'Owen', 'Ines', 'Tobias', 'Nadia', 'Rafael', 'Greta', 'Samir'];
const LAST_NAMES = ['Quillfeather', 'Brightwater', 'Okonkwo-Vale', 'Marchetti', 'Lindqvist', 'Ashgrove', 'Fairbanks', 'Delacroix', 'Thornbury', 'Nakashima', 'Villanueva', 'Halvorsen'];
const STREETS = ['Juniper', 'Larkspur', 'Cedar Hollow', 'Bramble', 'Saltmarsh', 'Kestrel', 'Willowmere', 'Foxglove', 'Harbor View', 'Quarry'];
const STREET_TYPES: [long: string, short: string][] = [
  ['Street', 'St'],
  ['Avenue', 'Ave'],
  ['Lane', 'Ln'],
  ['Drive', 'Dr'],
  ['Court', 'Ct'],
];
const WALLS = ['W-12', 'W-07', 'W-14', 'W-03', 'W-09'];

const FIRST_TEXTS = [
  TRACED_RAW_TEXT,
  'This is {name}. The wall behind the tub is wet to the touch after every shower. Email me at {email}.',
  'Paint bubbling on the wet-area wall next to the shower valve. Please call {phone}.',
  'Moisture coming through the bathroom wall panel at {address}. Baseboard is swelling.',
  'Damp patch on the shower wall, getting bigger. {name}, {phone}.',
  'There is a musty smell and a dark line where the bathroom wall meets the floor. Reach me at {email}.',
  'Water seeping from the wall panel behind the vanity. Contact {name} on {phone}.',
];

const FOLLOW_UP_TEXTS = [
  'Second report: the stain on the shower wall is back after the earlier visit. Call {phone}.',
  'Following up: the bathroom wall is leaking again, now near the window. {name}.',
  'Still seeing water on the wet-area wall. Please send someone to {address}. Email {email}.',
];

const OTHER_TEXTS: [RawComplaint['category'], string][] = [
  ['door_adjustment', 'Front door sticks in the frame. This is {name}, {phone}.'],
  ['hvac_noise', 'Rattling noise from the air handler at night. Email {email}.'],
  ['window_condensation', 'Condensation on the bedroom window every morning. {name}.'],
  ['paint_finish', 'Hairline crack in the hallway paint. Call me at {phone}.'],
];

function fill(template: string, c: { name: string; phone: string; email: string; address: string }): string {
  return template
    .replaceAll('{name}', c.name)
    .replaceAll('{phone}', c.phone)
    .replaceAll('{email}', c.email)
    .replaceAll('{address}', c.address);
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

type HomeKind = 'verified' | 'inferred' | 'modified' | 'unknown';

interface HomeSpec {
  crewId: string;
  kind: HomeKind;
  revision: Revision; // actual revision (unknown homes still have one; the records just can't show it)
  leak: boolean; // verified homes only: has at least one leak complaint
}

interface HomeGen extends HomeSpec {
  homeId: string;
  contractId: string;
  customer: { name: string; phone: string; email: string; address: string; addressVariant: string };
  buildMs: number;
  installMs: number;
  serial: string | null;
  wall: string;
}

const PLM_REV_C_EFFECTIVE = Date.parse('2025-03-01T00:00:00Z');
const COMPLAINT_START = Date.parse('2025-10-01T00:00:00Z');
const COMPLAINT_SPAN_DAYS = 415;

export function generateRaw(spec: ScenarioSpec): RawDataset {
  const rnd = mulberry32(spec.seed);

  // 1. Homes ---------------------------------------------------------------
  const specs: HomeSpec[] = [];
  for (const crew of CREWS) {
    const v = spec.verifiedHomes[crew.crewId];
    for (const rev of ['C', 'B'] as Revision[]) {
      const [leak, verified] = v[rev];
      for (let k = 0; k < verified; k++) specs.push({ crewId: crew.crewId, kind: 'verified', revision: rev, leak: k < leak });
    }
    const u = spec.unverified[crew.crewId];
    for (let k = 0; k < u.inferred; k++) specs.push({ crewId: crew.crewId, kind: 'inferred', revision: k % 2 === 0 ? 'C' : 'B', leak: false });
    for (let k = 0; k < u.modified; k++) specs.push({ crewId: crew.crewId, kind: 'modified', revision: k % 2 === 0 ? 'C' : 'B', leak: false });
    for (let k = 0; k < u.unknown; k++) specs.push({ crewId: crew.crewId, kind: 'unknown', revision: k % 2 === 0 ? 'C' : 'B', leak: false });
  }

  const homes: HomeGen[] = shuffle(specs, rnd).map((s, i) => {
    const first = FIRST_NAMES[Math.floor(rnd() * FIRST_NAMES.length)];
    const last = LAST_NAMES[Math.floor(rnd() * LAST_NAMES.length)];
    const [longType, shortType] = STREET_TYPES[i % STREET_TYPES.length];
    const street = STREETS[Math.floor(rnd() * STREETS.length)];
    const number = 100 + i * 7;
    const phone = `(555) 0${pad(10 + (i % 90), 2)}-${pad(1000 + ((i * 7919) % 9000), 4)}`;
    const buildMs =
      s.revision === 'C'
        ? Date.parse('2025-03-05T00:00:00Z') + Math.floor(rnd() * 184) * DAY
        : Date.parse('2024-03-01T00:00:00Z') + Math.floor(rnd() * 355) * DAY;
    return {
      ...s,
      homeId: `H-${pad(i + 1, 4)}`,
      contractId: `CT-${20001 + i}`,
      customer: {
        name: `${first} ${last}`,
        phone,
        email: `${first.toLowerCase()}.${last.toLowerCase()}${i}@mail.example.test`,
        address: `${number} ${street} ${longType}`,
        addressVariant: `${number} ${street} ${shortType}.`,
      },
      buildMs,
      installMs: buildMs + (10 + Math.floor(rnd() * 16)) * DAY,
      serial: null,
      wall: WALLS[i % WALLS.length],
    };
  });

  // 2. Canonical leak complaints, ordered ---------------------------------------
  type Slot = { homeId: string };
  const slots: Slot[] = [];
  for (const crew of CREWS) {
    const crewLeakHomes = homes.filter((h) => h.crewId === crew.crewId && h.kind === 'verified' && h.leak);
    const seconds = spec.verifiedComplaints[crew.crewId] - crewLeakHomes.length;
    crewLeakHomes.forEach((h, idx) => {
      slots.push({ homeId: h.homeId });
      if (idx < seconds) slots.push({ homeId: h.homeId });
    });
    for (const h of homes.filter((x) => x.crewId === crew.crewId && x.kind !== 'verified')) slots.push({ homeId: h.homeId });
  }
  const ordered = shuffle(slots, rnd);
  const homeById = new Map(homes.map((h) => [h.homeId, h]));

  // CMP-48213 sits at canonical index 106 (IDs step by 2, see below). Make it a
  // verified rev C crew-3 complaint by swapping in the nearest such slot.
  const tracedIndex = (Number(TRACED_COMPLAINT_ID.slice(4)) - 48001) / 2;
  const isTracedKind = (s: Slot) => {
    const h = homeById.get(s.homeId)!;
    return h.kind === 'verified' && h.revision === 'C' && h.crewId === 'crew-3';
  };
  if (!isTracedKind(ordered[tracedIndex])) {
    let j = -1;
    for (let d = 1; d < ordered.length && j < 0; d++) {
      if (tracedIndex + d < ordered.length && isTracedKind(ordered[tracedIndex + d])) j = tracedIndex + d;
      else if (tracedIndex - d >= 0 && isTracedKind(ordered[tracedIndex - d])) j = tracedIndex - d;
    }
    [ordered[tracedIndex], ordered[j]] = [ordered[j], ordered[tracedIndex]];
  }
  const tracedHome = homeById.get(ordered[tracedIndex].homeId)!;

  // 3. Serials and build records (verified + modified homes only) -------------
  const serialHomes = homes.filter((h) => h.kind === 'verified' || h.kind === 'modified');
  // Give the traced home serial P-7731 (index 331 from P-7400), swapping position.
  const tracedSerialIndex = Number(TRACED_SERIAL.slice(2)) - 7400;
  const pos = serialHomes.indexOf(tracedHome);
  [serialHomes[pos], serialHomes[tracedSerialIndex]] = [serialHomes[tracedSerialIndex], serialHomes[pos]];
  serialHomes.forEach((h, j) => {
    h.serial = `P-${7400 + j}`;
  });

  const netsuiteBuilds: RawNetsuiteBuild[] = serialHomes.map((h, j) => ({
    buildId: `WO-${10001 + j}`,
    serial: h.serial!,
    item: PANEL_ITEM,
    bomRevision: h.revision,
    builtAt: isoMs(h.buildMs + 14 * 3_600_000),
    version: 1 + (j % 3),
  }));

  const procoreProjects: RawProcoreProject[] = homes.map((h, i) => ({
    projectId: h.homeId,
    contractId: h.contractId,
    lotAddress: h.customer.address,
    crewId: h.crewId,
    buildDate: h.kind === 'unknown' ? null : dateOnly(h.buildMs),
    version: 1 + (i % 2),
  }));

  const procoreInstalls: RawProcoreInstall[] = homes.map((h, i) => ({
    installId: `INS-${pad(i + 1, 4)}`,
    projectId: h.homeId,
    item: PANEL_ITEM,
    serial: h.serial,
    location: `bathroom, wall ${h.wall}`,
    crewId: h.crewId,
    installedAt: isoMs(h.installMs + 16 * 3_600_000),
    version: 1 + (i % 3),
  }));

  // 4. Field changes: modified homes get a configuration-changing Procore change
  //    event; the first few are also logged as a Sheet row (same issue, counted once).
  const procoreChangeEvents: RawProcoreChangeEvent[] = [];
  const sheetRows: RawSheetRow[] = [];
  const changeDescriptions = [
    'Shower-wall membrane replaced after installation',
    'Wet-area panel resealed with field-applied sealant; original gasket removed',
    'Panel W-section cut and patched for plumbing reroute',
  ];
  homes
    .filter((h) => h.kind === 'modified')
    .forEach((h, k) => {
      const at = h.installMs + (30 + k * 3) * DAY;
      procoreChangeEvents.push({
        changeEventId: `CE-${3001 + k}`,
        projectId: h.homeId,
        serial: h.serial!,
        createdAt: isoMs(at),
        description: changeDescriptions[k % changeDescriptions.length],
        altersPanelConfiguration: true,
        version: 1,
      });
      if (k < 4) {
        sheetRows.push({
          row: 12 + k * 5,
          projectId: h.homeId,
          serial: h.serial,
          loggedAt: isoMs(at + DAY),
          note: `${changeDescriptions[k % changeDescriptions.length]} (logged by site lead)`,
          version: 1,
        });
      }
    });
  // Unrelated Sheet rows (no panel serial) that the field-change step must ignore.
  for (let k = 0; k < 6; k++) {
    const h = homes[(k * 37) % homes.length];
    sheetRows.push({
      row: 40 + k,
      projectId: h.homeId,
      serial: null,
      loggedAt: isoMs(h.installMs + 5 * DAY),
      note: ['Downspout loose at rear', 'Driveway sealant touch-up', 'Garage door sensor misaligned'][k % 3],
      version: 1,
    });
  }
  sheetRows.sort((a, b) => a.row - b.row);

  // 5. Raw complaints: canonical leak complaints at odd offsets (CMP-48001, 48003, ...),
  //    with other raw records interleaved: same-day duplicates via a second channel, and
  //    non-leak categories. The core layer filters and deduplicates them.
  const complaints: RawComplaint[] = [];
  const seenHome = new Set<string>();
  ordered.forEach((slot, i) => {
    const h = homeById.get(slot.homeId)!;
    const dayMs = COMPLAINT_START + Math.floor((i * COMPLAINT_SPAN_DAYS) / ordered.length) * DAY;
    const atMs = dayMs + (8 * 60 + ((i * 37) % 480)) * 60_000;
    const isFollowUp = seenHome.has(h.homeId);
    seenHome.add(h.homeId);
    const caseNo = 48001 + i * 2;
    const caseId = `CMP-${caseNo}`;
    let template: string;
    if (caseId === TRACED_COMPLAINT_ID) template = TRACED_RAW_TEXT;
    else if (isFollowUp) template = FOLLOW_UP_TEXTS[i % FOLLOW_UP_TEXTS.length];
    else template = FIRST_TEXTS[1 + (i % (FIRST_TEXTS.length - 1))];
    const unknownHome = h.kind === 'unknown';
    complaints.push({
      caseId,
      receivedAt: isoMs(atMs),
      channel: (['phone', 'web', 'email'] as const)[i % 3],
      category: 'wall_panel_leak',
      customerName: h.customer.name,
      customerPhone: h.customer.phone,
      customerEmail: h.customer.email,
      serviceAddress: unknownHome ? h.customer.addressVariant : h.customer.address,
      contractId: unknownHome ? null : h.contractId,
      body: fill(template, h.customer),
      version: 1 + (i % 3),
    });

    // interleaved non-canonical raw record
    const otherId = `CMP-${caseNo + 1}`;
    if (i % 7 === 3 && !unknownHome) {
      complaints.push({
        caseId: otherId,
        receivedAt: isoMs(atMs + 2 * 3_600_000),
        channel: 'email',
        category: 'wall_panel_leak',
        customerName: h.customer.name,
        customerPhone: h.customer.phone,
        customerEmail: h.customer.email,
        serviceAddress: h.customer.address,
        contractId: h.contractId,
        body: fill('Emailing as well as calling: water on the bathroom wall again. {name}, {phone}.', h.customer),
        version: 1,
      });
    } else {
      const other = homes[(i * 53) % homes.length];
      const [category, text] = OTHER_TEXTS[i % OTHER_TEXTS.length];
      complaints.push({
        caseId: otherId,
        receivedAt: isoMs(atMs + 3 * 3_600_000),
        channel: 'web',
        category,
        customerName: other.customer.name,
        customerPhone: other.customer.phone,
        customerEmail: other.customer.email,
        serviceAddress: other.customer.address,
        contractId: other.contractId,
        body: fill(text, other.customer),
        version: 1,
      });
    }
  });

  const plmRevisions: RawPlmRevision[] = [
    {
      recordId: 'PLM-WP-210-B',
      item: PANEL_ITEM,
      revision: 'B',
      status: 'released',
      effectiveFrom: '2023-06-01',
      effectiveTo: dateOnly(PLM_REV_C_EFFECTIVE - DAY),
      changeOrder: 'ECO-0298',
      bom: [
        { line: 10, partNumber: 'PN-4410', description: 'Panel core, 2440 x 1220 mm', qty: 1 },
        { line: 20, partNumber: 'PN-5120', description: 'Wet-area membrane, 1.2 mm', qty: 1 },
        { line: 30, partNumber: 'PN-6031', description: 'EPDM base gasket', qty: 2 },
        { line: 40, partNumber: 'PN-7002', description: 'Fastener kit', qty: 1 },
      ],
      version: 4,
    },
    {
      recordId: 'PLM-WP-210-C',
      item: PANEL_ITEM,
      revision: 'C',
      status: 'released',
      effectiveFrom: dateOnly(PLM_REV_C_EFFECTIVE),
      effectiveTo: null,
      changeOrder: 'ECO-0412',
      bom: [
        { line: 10, partNumber: 'PN-4410', description: 'Panel core, 2440 x 1220 mm', qty: 1 },
        { line: 20, partNumber: 'PN-5188', description: 'Wet-area membrane, 0.8 mm laminate', qty: 1 },
        { line: 30, partNumber: 'PN-6031', description: 'EPDM base gasket', qty: 2 },
        { line: 40, partNumber: 'PN-7002', description: 'Fastener kit', qty: 1 },
        { line: 50, partNumber: 'PN-6140', description: 'Seal-line tape, 25 mm', qty: 3 },
      ],
      version: 2,
    },
  ];

  const plmChanges: RawPlmChange[] = [
    {
      ecoId: 'ECO-0298',
      item: PANEL_ITEM,
      fromRevision: 'A',
      toRevision: 'B',
      status: 'released',
      releasedAt: '2023-06-01',
      reason: 'Added a second EPDM base gasket.',
      approvedBy: ['Design engineering', 'Manufacturing engineering', 'Quality'],
      version: 3,
    },
    {
      ecoId: 'ECO-0412',
      item: PANEL_ITEM,
      fromRevision: 'B',
      toRevision: 'C',
      status: 'released',
      releasedAt: dateOnly(PLM_REV_C_EFFECTIVE),
      reason: 'Thinner laminate membrane and added seal-line tape to cut panel weight.',
      approvedBy: ['Design engineering', 'Manufacturing engineering', 'Quality', 'Procurement'],
      version: 2,
    },
  ];

  const pdmFiles: RawPdmFile[] = [
    { fileId: 'WP-210.SLDDRW@4', fileName: 'WP-210.SLDDRW', fileVersion: 4, revisionLabel: 'B', state: 'Obsolete', checkedInAt: '2023-05-24T17:12:00Z', checksum: 'sample-sha256:4b1e0c7a', version: 2 },
    { fileId: 'WP-210.SLDDRW@6', fileName: 'WP-210.SLDDRW', fileVersion: 6, revisionLabel: 'C (draft)', state: 'Obsolete', checkedInAt: '2025-02-11T15:40:00Z', checksum: 'sample-sha256:a90d33f2', version: 1 },
    { fileId: 'WP-210.SLDDRW@7', fileName: 'WP-210.SLDDRW', fileVersion: 7, revisionLabel: 'C', state: 'Released', checkedInAt: '2025-02-26T19:05:00Z', checksum: 'sample-sha256:9f2c61be', version: 1 },
  ];

  const pdmLinks: RawPdmLink[] = [
    { linkId: 'LINK-WP-210-B', arenaRecordId: 'PLM-WP-210-B', changeOrder: 'ECO-0298', fileId: 'WP-210.SLDDRW@4', linkedAt: '2023-06-01T13:00:00Z', version: 1 },
    { linkId: 'LINK-WP-210-C', arenaRecordId: 'PLM-WP-210-C', changeOrder: 'ECO-0412', fileId: 'WP-210.SLDDRW@7', linkedAt: '2025-03-01T13:00:00Z', version: 1 },
  ];

  const xref: RawXref[] = [
    { netsuiteItem: PANEL_ITEM, netsuiteRevision: 'B', plmRecordId: 'PLM-WP-210-B' },
    { netsuiteItem: PANEL_ITEM, netsuiteRevision: 'C', plmRecordId: 'PLM-WP-210-C' },
  ];

  return {
    scenarioId: spec.id,
    complaints,
    procoreProjects,
    procoreInstalls,
    procoreChangeEvents,
    netsuiteBuilds,
    plmRevisions,
    plmChanges,
    pdmFiles,
    pdmLinks,
    sheetRows,
    xref,
  };
}

/** Every PII string in a raw dataset. Used only by tests to prove nothing leaks. */
export function collectRawPii(raw: RawDataset): string[] {
  const out = new Set<string>();
  for (const c of raw.complaints) {
    out.add(c.customerName);
    out.add(c.customerPhone);
    out.add(c.customerEmail);
    out.add(c.serviceAddress);
  }
  for (const p of raw.procoreProjects) out.add(p.lotAddress);
  return [...out];
}

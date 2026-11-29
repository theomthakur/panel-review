// SERVING LAYER: complaint list and per-complaint evidence chain.

import type { ComplaintPage, ComplaintSummary, EvidenceChain, EvidenceLink, Grade, ProvenRecord, Revision, SourceRecord } from '../types';
import { PANEL_ITEM } from '../config';
import type { CoreComplaint, CoreDataset } from '../data/core';
import { freshnessFor } from '../sources/ingest';

export function toSummary(core: CoreDataset, c: CoreComplaint): ComplaintSummary {
  const home = c.homeId ? core.homes.get(c.homeId)! : null;
  return {
    id: c.id,
    receivedAt: c.receivedAt,
    category: c.category,
    textRedacted: c.textRedacted,
    grade: c.grade,
    homeId: c.homeId,
    crewId: home?.crewId ?? null,
    crewName: home?.crewName ?? null,
    region: home?.region ?? null,
    revision: c.revision,
  };
}

export interface ComplaintFilter {
  grade?: Grade;
  crewId?: string;
  revision?: Revision;
  from?: string;
  through?: string;
  sort?: 'newest' | 'oldest';
  offset: number;
  limit: number;
}

export function listComplaints(core: CoreDataset, f: ComplaintFilter): ComplaintPage {
  const all = core.complaints
    .map((c) => toSummary(core, c))
    .filter((c) => (f.grade ? c.grade === f.grade : true))
    .filter((c) => (f.crewId ? c.crewId === f.crewId : true))
    .filter((c) => (f.revision ? c.revision === f.revision : true))
    .filter((c) => !f.from || c.receivedAt.slice(0, 10) >= f.from)
    .filter((c) => !f.through || c.receivedAt.slice(0, 10) <= f.through)
    .sort((a, b) => {
      if (!f.sort) return a.id.localeCompare(b.id);
      const byDate = Date.parse(a.receivedAt) - Date.parse(b.receivedAt);
      return (f.sort === 'oldest' ? byDate : -byDate) || a.id.localeCompare(b.id);
    });
  return { items: all.slice(f.offset, f.offset + f.limit), total: all.length, offset: f.offset, limit: f.limit };
}

const LABELS = {
  complaint_to_home: 'Complaint to home',
  home_to_installed_panel: 'Home to installed panel (Procore)',
  panel_to_build_record: 'Panel to factory build (NetSuite)',
  build_to_plm_revision: 'Build revision to released design (Arena PLM)',
  release_to_drawing: 'Released design to drawing (SolidWorks PDM)',
  field_changes_after_install: 'Field changes after install',
} as const;

/** Who checks a broken link. Roles, never people. */
export const OWNERS = {
  complaint: 'Customer service: confirm the home with the customer.',
  serial: 'Field operations: add the panel serial to the Procore install record.',
  build: 'Manufacturing operations: find the NetSuite build record for this serial.',
  conflict: 'Manufacturing engineering (owner of the work-order BOM revision in NetSuite), with the Arena change analyst for the release.',
  drawing: 'Design engineering (SolidWorks PDM vault admin): link the released drawing version to the Arena release.',
} as const;

const prove = (r: SourceRecord, proves: string): ProvenRecord => ({ ...r, proves });

export function evidenceChain(core: CoreDataset, complaintId: string): EvidenceChain | null {
  const c = core.complaintsById.get(complaintId);
  if (!c) return null;
  const summary = toSummary(core, c);
  const panel = c.homeId ? core.panels.get(c.homeId)! : null;
  const links: EvidenceLink[] = [];

  // 1. complaint -> home
  if (!panel) {
    links.push({
      step: 'complaint_to_home',
      label: LABELS.complaint_to_home,
      status: 'missing',
      method: 'No contract ID, and no unambiguous address match',
      note: 'Unlinked complaints are counted, excluded from revision attribution, and queued for customer service.',
      owner: OWNERS.complaint,
      records: [prove(c.record, 'A customer reported a wall-panel leak. It does not say which home or panel.')],
    });
  } else {
    const byContract = c.linkMethod === 'contract_id';
    links.push({
      step: 'complaint_to_home',
      label: LABELS.complaint_to_home,
      status: 'linked',
      method: byContract ? 'Exact contract ID match (deterministic)' : `Normalized address matched to lot address (probabilistic, confidence ${c.linkConfidence?.toFixed(2)})`,
      note: `Complaint linked to home ${c.homeId}.${c.duplicateIds.length ? ` Duplicate source records grouped under this complaint: ${c.duplicateIds.join(', ')}.` : ''}`,
      owner: null,
      records: [
        prove(c.record, 'The customer reported a leak at this home, and when.'),
        prove(panel.projectRecord, `Home ${c.homeId} exists in Procore and which crew built it.`),
      ],
    });
  }

  // 2. home -> installed panel (Procore)
  if (panel?.install.record) {
    links.push({
      step: 'home_to_installed_panel',
      label: LABELS.home_to_installed_panel,
      status: 'linked',
      method: 'Procore install record ties the panel serial to the lot; complaint room matched to panel location',
      note: `${PANEL_ITEM} serial ${panel.install.serial}, ${panel.install.location}, ${summary.crewName} (${summary.region}), installed ${panel.install.installedAt.slice(0, 10)}.`,
      owner: null,
      records: [prove(panel.install.record, `Panel serial ${panel.install.serial} was installed in this home's bathroom wall. It does not say which revision.`)],
    });
  } else {
    links.push({
      step: 'home_to_installed_panel',
      label: LABELS.home_to_installed_panel,
      status: 'missing',
      method: 'Procore install record checked',
      note: 'No panel serial recorded at installation.',
      owner: panel ? OWNERS.serial : null,
      records: panel ? [prove(panel.projectRecord, 'The home exists, but no panel serial was recorded at install.')] : [],
    });
  }

  // 3. panel -> build record (NetSuite)
  if (panel?.build) {
    links.push({
      step: 'panel_to_build_record',
      label: LABELS.panel_to_build_record,
      status: 'linked',
      method: 'Panel serial matched exactly to the NetSuite assembly build serial',
      note: `Build record states BOM rev ${panel.build.revision} consumed, built ${panel.build.builtAt.slice(0, 10)}.`,
      owner: null,
      records: [prove(panel.build.record, `The factory built serial ${panel.install.serial} against BOM rev ${panel.build.revision} on ${panel.build.builtAt.slice(0, 10)}.`)],
    });
  } else {
    const hasSerial = !!panel?.install.serial;
    links.push({
      step: 'panel_to_build_record',
      label: LABELS.panel_to_build_record,
      status: 'missing',
      method: hasSerial ? `Searched NetSuite builds for serial ${panel!.install.serial}` : 'Requires a panel serial',
      note: hasSerial ? `No NetSuite build record for serial ${panel!.install.serial}.` : 'No serial, so no NetSuite build record can be matched.',
      owner: hasSerial ? OWNERS.build : null,
      records: [],
    });
  }

  // 4. build revision -> released design (Arena PLM)
  const rel = panel?.plm ? core.design[panel.plm.revision] : undefined;
  const arenaRecords = (why: string): ProvenRecord[] =>
    rel
      ? [
          prove(rel.release, why),
          prove(rel.bom, `The parts list released for rev ${rel.revision} (${rel.bomLines} lines).`),
          ...(rel.changeOrder ? [prove(rel.changeOrder, `Change ${rel.changeOrderId} released rev ${rel.revision} on ${rel.effectiveFrom}, with its reason and approvals.`)] : []),
        ]
      : [];
  if (panel?.conflict && panel.build && rel) {
    const k = panel.conflict;
    links.push({
      step: 'build_to_plm_revision',
      label: LABELS.build_to_plm_revision,
      status: 'conflicting',
      method: 'NetSuite build date checked against the Arena release window of the claimed revision',
      note: `${k.reason} The app can't tell which revision is in the wall, so this complaint is left out of the rates until the records agree.`,
      owner: OWNERS.conflict,
      records: [
        prove(panel.build.record, `The factory claims rev ${k.claimed}, built on ${k.builtOn}.`),
        ...arenaRecords(`Rev ${rel.revision} was released on ${rel.effectiveFrom}, after this build date, so the claim can't be confirmed.`),
      ],
    });
  } else if (panel?.plm?.method === 'xref' && panel.build && rel) {
    links.push({
      step: 'build_to_plm_revision',
      label: LABELS.build_to_plm_revision,
      status: 'linked',
      method: 'NetSuite item + revision mapped to the Arena item revision; build date inside its release window',
      note: `NetSuite ${PANEL_ITEM} rev ${panel.build.revision} maps to Arena ${rel.release.sourceId}, released ${rel.effectiveFrom} by ${rel.changeOrderId}. Built ${panel.build.builtAt.slice(0, 10)}, inside the release window.`,
      owner: null,
      records: arenaRecords(`Rev ${rel.revision} was the released design when this panel was built.`),
    });
  } else if (panel?.plm?.method === 'effectivity' && rel) {
    const home = core.homes.get(panel.homeId)!;
    links.push({
      step: 'build_to_plm_revision',
      label: LABELS.build_to_plm_revision,
      status: 'inferred',
      method: "Arena revision effective on the home's build date",
      note: `Rev ${panel.plm.revision} was effective on ${home.buildDate}. This is design intent, not proof of what was installed.`,
      owner: null,
      records: [...arenaRecords(`Rev ${rel.revision} was released on the home's build date: what should have been built, not proof of what was.`), prove(panel.projectRecord, `Procore records the home's panel build date as ${home.buildDate}.`)],
    });
  } else {
    links.push({
      step: 'build_to_plm_revision',
      label: LABELS.build_to_plm_revision,
      status: 'missing',
      method: 'Needs a build record or a recorded build date',
      note: 'No build record and no recorded build date, so no revision can be attributed. Never filled by reasoning.',
      owner: null,
      records: [],
    });
  }

  // 5. released design -> drawing (SolidWorks PDM). A separate gap: never changes the grade.
  const revisionLinked = links[3].status === 'linked' || links[3].status === 'inferred';
  if (rel && revisionLinked && rel.drawing) {
    const dw = rel.drawing;
    links.push({
      step: 'release_to_drawing',
      label: LABELS.release_to_drawing,
      status: 'linked',
      method: 'SolidWorks PDM release link from the Arena revision to one drawing file version',
      note: `Arena ${rel.release.sourceId} is linked to ${dw.fileName} version ${dw.fileVersion} (${dw.state}). Sample metadata: no CAD file is stored here.`,
      owner: null,
      records: [
        prove(dw.link, `This exact drawing version was released with ${rel.changeOrderId}.`),
        prove(dw.file, `The drawing file and version engineering would open for rev ${rel.revision}.`),
      ],
    });
  } else if (rel && revisionLinked) {
    links.push({
      step: 'release_to_drawing',
      label: LABELS.release_to_drawing,
      status: 'missing',
      method: `SolidWorks PDM checked for a drawing linked to Arena ${rel.release.sourceId}`,
      note: `No drawing version is linked to the Arena rev ${rel.revision} release. The build-to-Arena match above still stands; only the drawing is missing.`,
      owner: OWNERS.drawing,
      records: [prove(rel.release, `The Arena release exists; it just has no linked drawing version.`)],
    });
  } else {
    links.push({
      step: 'release_to_drawing',
      label: LABELS.release_to_drawing,
      status: 'missing',
      method: 'Needs a released revision',
      note: links[3].status === 'conflicting' ? 'Not looked up: the revision is in conflict, so there is no single drawing to point to.' : 'No revision, so there is no drawing to look up.',
      owner: null,
      records: [],
    });
  }

  // 6. field changes after install
  const sheetsStale = freshnessFor(core.scenarioId).find((s) => s.sourceSystem === 'sheets')!;
  const staleNote = sheetsStale.stale ? ` Field-issue Sheet data is as of ${sheetsStale.lastSyncedAt}.` : '';
  if (panel && panel.fieldChanges.length > 0) {
    links.push({
      step: 'field_changes_after_install',
      label: LABELS.field_changes_after_install,
      status: 'changed',
      method: 'Procore change events and field-issue Sheet rows referencing the panel serial, dated after installation',
      note: `${panel.fieldChanges[0].description}. The installed configuration differs from the released revision.${panel.fieldChanges.length > 1 ? ' The Sheet row records the same issue and is counted once.' : ''}`,
      owner: null,
      records: panel.fieldChanges.map((f) => prove(f.record, 'The panel was altered after installation, so it no longer matches the released design.')),
    });
  } else {
    links.push({
      step: 'field_changes_after_install',
      label: LABELS.field_changes_after_install,
      status: 'none_found',
      method: 'Procore change events and field-issue Sheet checked',
      note: `No field change recorded${panel?.install.serial ? ` for serial ${panel.install.serial}` : ' for this home'} after installation. Assumed unchanged only because both sources were checked.${staleNote}`,
      owner: null,
      records: [],
    });
  }

  return {
    complaint: { ...summary, customer: '[restricted]' },
    grade: c.grade,
    gradeReason: gradeReason(c.grade, summary.revision, panel?.install.serial ?? null),
    trace: traceOf(c.grade, links, summary.revision),
    links,
  };
}

function traceOf(grade: Grade, links: EvidenceLink[], rev: Revision | null): EvidenceChain['trace'] {
  const step = (s: EvidenceLink['step']) => links.find((l) => l.step === s)!;
  const arena = step('build_to_plm_revision');
  const drawing = step('release_to_drawing');
  if (arena.status === 'conflicting') {
    return { status: 'conflict', summary: "NetSuite and Arena disagree on the revision, so the app can't verify which one is installed.", owner: arena.owner };
  }
  if (grade === 'modified') {
    return { status: 'modified', summary: `Traced to rev ${rev}${drawing.status === 'linked' ? ' and its drawing' : ''}, but the panel was changed in the field after install, so it no longer matches the released design.`, owner: drawing.status === 'linked' ? null : drawing.owner };
  }
  if (grade === 'verified') {
    if (drawing.status !== 'linked') {
      return { status: 'drawing_missing', summary: `Rev ${rev} is verified from the install to the Arena release, but no SolidWorks drawing is linked to that release. Only the drawing is missing.`, owner: drawing.owner };
    }
    return { status: 'verified', summary: `Traced from the Procore install to the NetSuite build, the Arena rev ${rev} release and its SolidWorks drawing. Every link agrees.`, owner: null };
  }
  const broken = links.find((l) => l.status === 'missing' || l.status === 'inferred');
  return {
    status: 'incomplete',
    summary: broken ? `The trace stops at "${broken.label}" (${broken.status}), so the installed revision isn't verified.` : "The installed revision isn't verified.",
    owner: broken?.owner ?? null,
  };
}

function gradeReason(grade: Grade, rev: Revision | null, serial: string | null): string {
  switch (grade) {
    case 'verified':
      return `Panel serial ${serial} is tied to this home in Procore, the NetSuite build record states rev ${rev}, and it matches the Arena release for that date. No field change found.`;
    case 'modified':
      return `Built and installed as rev ${rev} (serial ${serial}), but a field change after installation altered the panel, so the installed configuration differs from the released revision.`;
    case 'inferred':
      return `No panel serial was recorded. Rev ${rev} is inferred from the Arena revision effective on the home's build date: plausible, not proven.`;
    case 'unknown':
      return 'No panel serial or no build record, so the installed revision is unknown.';
    case 'conflicting':
      return `NetSuite and Arena disagree on the revision for serial ${serial}. Both records are shown; the complaint is left out of the rates until the data owner resolves it.`;
  }
}

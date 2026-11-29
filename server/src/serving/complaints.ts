// SERVING LAYER: complaint list and per-complaint evidence chain.

import type { ComplaintPage, ComplaintSummary, EvidenceChain, EvidenceLink, Grade, Revision } from '../types';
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
  offset: number;
  limit: number;
}

export function listComplaints(core: CoreDataset, f: ComplaintFilter): ComplaintPage {
  const all = core.complaints
    .map((c) => toSummary(core, c))
    .filter((c) => (f.grade ? c.grade === f.grade : true))
    .filter((c) => (f.crewId ? c.crewId === f.crewId : true))
    .filter((c) => (f.revision ? c.revision === f.revision : true))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { items: all.slice(f.offset, f.offset + f.limit), total: all.length, offset: f.offset, limit: f.limit };
}

const LABELS = {
  complaint_to_home: 'Complaint to home',
  home_to_installed_panel: 'Home to installed panel',
  panel_to_build_record: 'Panel to factory build record',
  build_to_plm_revision: 'Build BOM revision to PLM revision',
  field_changes_after_install: 'Field changes after install',
} as const;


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
      records: [c.record],
    });
  } else {
    const byContract = c.linkMethod === 'contract_id';
    links.push({
      step: 'complaint_to_home',
      label: LABELS.complaint_to_home,
      status: 'linked',
      method: byContract ? 'Exact contract ID match (deterministic)' : `Normalized address matched to lot address (probabilistic, confidence ${c.linkConfidence?.toFixed(2)})`,
      note: `Complaint linked to home ${c.homeId}.${c.duplicateIds.length ? ` Duplicate source records grouped under this complaint: ${c.duplicateIds.join(', ')}.` : ''}`,
      records: [c.record, panel.projectRecord],
    });
  }

  // 2. home -> installed panel
  if (panel?.install.record) {
    links.push({
      step: 'home_to_installed_panel',
      label: LABELS.home_to_installed_panel,
      status: 'linked',
      method: 'Procore install record ties panel serial to the lot; complaint room matched to panel location',
      note: `${PANEL_ITEM} serial ${panel.install.serial}, ${panel.install.location}, ${summary.crewName} (${summary.region}), installed ${panel.install.installedAt.slice(0, 10)}.`,
      records: [panel.install.record],
    });
  } else {
    links.push({
      step: 'home_to_installed_panel',
      label: LABELS.home_to_installed_panel,
      status: 'missing',
      method: 'Procore install record checked',
      note: 'No panel serial recorded at installation.',
      records: panel ? [panel.projectRecord] : [],
    });
  }

  // 3. panel -> build record
  if (panel?.build) {
    links.push({
      step: 'panel_to_build_record',
      label: LABELS.panel_to_build_record,
      status: 'linked',
      method: 'Panel serial matched exactly to the NetSuite assembly build serial',
      note: `Build record states BOM rev ${panel.build.revision} consumed, built ${panel.build.builtAt.slice(0, 10)}.`,
      records: [panel.build.record],
    });
  } else {
    links.push({
      step: 'panel_to_build_record',
      label: LABELS.panel_to_build_record,
      status: 'missing',
      method: 'Requires a panel serial',
      note: 'No serial, so no NetSuite build record can be matched.',
      records: [],
    });
  }

  // 4. build -> PLM revision
  if (panel?.plm?.method === 'xref' && panel.build) {
    links.push({
      step: 'build_to_plm_revision',
      label: LABELS.build_to_plm_revision,
      status: 'linked',
      method: 'NetSuite item + revision mapped to PLM part + revision through the xref mapping',
      note: `NetSuite ${PANEL_ITEM} rev ${panel.build.revision} maps to ${panel.plm.record.sourceId}.`,
      records: [panel.build.record, panel.plm.record],
    });
  } else if (panel?.plm?.method === 'effectivity') {
    const home = core.homes.get(panel.homeId)!;
    links.push({
      step: 'build_to_plm_revision',
      label: LABELS.build_to_plm_revision,
      status: 'inferred',
      method: "PLM revision effective on the home's build date",
      note: `Rev ${panel.plm.revision} was effective on ${home.buildDate}. This is design intent, not proof of what was installed.`,
      records: [panel.plm.record, panel.projectRecord],
    });
  } else {
    links.push({
      step: 'build_to_plm_revision',
      label: LABELS.build_to_plm_revision,
      status: 'missing',
      method: 'Needs a build record or a recorded build date',
      note: 'No build record and no recorded build date, so no revision can be attributed. Never filled by reasoning.',
      records: [],
    });
  }

  // 5. field changes after install
  const sheetsStale = freshnessFor(core.scenarioId).find((s) => s.sourceSystem === 'sheets')!;
  const staleNote = sheetsStale.stale ? ` Field-issue Sheet data is as of ${sheetsStale.lastSyncedAt}.` : '';
  if (panel && panel.fieldChanges.length > 0) {
    links.push({
      step: 'field_changes_after_install',
      label: LABELS.field_changes_after_install,
      status: 'changed',
      method: 'Procore change events and field-issue Sheet rows referencing the panel serial, dated after installation',
      note: `${panel.fieldChanges[0].description}. The installed configuration differs from the released revision.${panel.fieldChanges.length > 1 ? ' The Sheet row records the same issue and is counted once.' : ''}`,
      records: panel.fieldChanges.map((f) => f.record),
    });
  } else {
    links.push({
      step: 'field_changes_after_install',
      label: LABELS.field_changes_after_install,
      status: 'none_found',
      method: 'Procore change events and field-issue Sheet checked',
      note: `No field change recorded${panel?.install.serial ? ` for serial ${panel.install.serial}` : ' for this home'} after installation. Assumed unchanged only because both sources were checked.${staleNote}`,
      records: [],
    });
  }

  return {
    complaint: { ...summary, customer: '[restricted]' },
    grade: c.grade,
    gradeReason: gradeReason(c.grade, summary.revision, panel?.install.serial ?? null),
    links,
  };
}

function gradeReason(grade: Grade, rev: Revision | null, serial: string | null): string {
  switch (grade) {
    case 'verified':
      return `Panel serial ${serial} is tied to this home in Procore, the NetSuite build record states rev ${rev}, and it maps to the PLM revision. No field change found.`;
    case 'modified':
      return `Built and installed as rev ${rev} (serial ${serial}), but a field change after installation altered the panel, so the installed configuration differs from the released revision.`;
    case 'inferred':
      return `No panel serial was recorded. Rev ${rev} is inferred from the PLM revision effective on the home's build date: plausible, not proven.`;
    case 'unknown':
      return 'No panel serial and no recorded build date, so the installed revision is unknown.';
    case 'conflicting':
      return 'Sources disagree on the installed revision; both records are cited and the conflict is routed to the data owner.';
  }
}

// CORE LAYER (stands in for the MDL's `core` schema + `link_evidence`).
//
// Reads the raw layer, and on the way in:
//   - redacts complaint text (names, phones, emails, addresses) and drops every
//     customer field, so PII never leaves raw;
//   - deduplicates complaints and keeps only wall-panel leak complaints;
//   - links complaint -> home -> installed panel -> build record -> Arena PLM release
//     -> SolidWorks PDM drawing, checks field changes after install, and computes a
//     grade per complaint from the data alone (§5.2). Nothing here is decided by a model.
//   - a build whose date falls outside the Arena release window of the revision it
//     claims is a conflict: the revision can't be verified. A missing drawing link is
//     a separate gap and never downgrades an otherwise verified build-to-Arena match.

import type { Grade, Revision, ScenarioId, SourceRecord, SourceSystem } from '../types';
import {
  CREWS,
  type RawComplaint,
  type RawDataset,
  type RawNetsuiteBuild,
  type RawPlmRevision,
  type RawProcoreChangeEvent,
  type RawProcoreInstall,
  type RawSheetRow,
} from './raw';
import { SOURCE_FRESHNESS } from './sources';

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

const PHONE_RE = /(\(\d{3}\)\s?\d{3}[-.\s]\d{4})|(\b\d{3}[-.]\d{3}[-.]\d{4}\b)/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+/g;
const ADDRESS_RE =
  /\b\d{1,5}\s+(?:[A-Z][a-z]+\s+){1,3}(?:Street|Avenue|Lane|Drive|Court|Road|Way|St|Ave|Ln|Dr|Ct|Rd)\b/g;
const INTRO_NAME_RE = /\b(This is|My name is|I am)\s+[A-Z][a-z]+(?:\s+[A-Z][A-Za-z'-]+)?/g;

/** Redact free text. `knownNames` are the record's own customer name fields. */
export function redactText(text: string, knownNames: string[] = []): string {
  let out = text;
  for (const name of knownNames.filter(Boolean).sort((a, b) => b.length - a.length)) {
    out = out.split(name).join('[redacted-name]');
  }
  return out
    .replace(EMAIL_RE, '[redacted-email]')
    .replace(PHONE_RE, '[redacted-phone]')
    .replace(ADDRESS_RE, '[redacted-address]')
    .replace(INTRO_NAME_RE, '$1 [redacted-name]');
}

function normalizeAddress(a: string): string {
  return a
    .toLowerCase()
    .replace(/[.,]/g, '')
    .replace(/\bstreet\b/g, 'st')
    .replace(/\bavenue\b/g, 'ave')
    .replace(/\blane\b/g, 'ln')
    .replace(/\bdrive\b/g, 'dr')
    .replace(/\bcourt\b/g, 'ct')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Core types (no PII anywhere below)
// ---------------------------------------------------------------------------

export interface CoreHome {
  homeId: string;
  crewId: string;
  crewName: string;
  region: string;
  buildDate: string | null;
}

export type FieldChangeRef = { record: SourceRecord; at: string; description: string };

/** One Arena release and what links to it: parts list, change order, and the PDM drawing. */
export interface DesignRelease {
  revision: Revision;
  release: SourceRecord;
  bom: SourceRecord;
  changeOrder: SourceRecord | null;
  changeOrderId: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  bomLines: number;
  drawing: { file: SourceRecord; link: SourceRecord; fileName: string; fileVersion: number; state: string } | null;
}

/** NetSuite and Arena disagree: the build date is outside the claimed revision's release window. */
export interface RevisionConflict {
  claimed: Revision; // what the NetSuite build record says
  builtOn: string; // date
  releasedOnBuildDate: Revision | null; // what Arena had released on that date
  reason: string;
}

export interface PanelResolution {
  homeId: string;
  projectRecord: SourceRecord;
  install: { record: SourceRecord | null; serial: string | null; location: string; installedAt: string };
  build: { record: SourceRecord; revision: Revision; builtAt: string } | null;
  plm: { record: SourceRecord; revision: Revision; method: 'xref' | 'effectivity' } | null;
  conflict: RevisionConflict | null;
  fieldChanges: FieldChangeRef[];
  /** true when the configuration-altering field-change sources were checked */
  fieldSourcesChecked: SourceSystem[];
  grade: Exclude<Grade, 'conflicting'> | 'conflicting';
  revision: Revision | null;
}

export interface CoreComplaint {
  id: string;
  receivedAt: string;
  category: 'wall_panel_leak';
  textRedacted: string;
  homeId: string | null;
  linkMethod: 'contract_id' | 'address_match' | null;
  linkConfidence: number | null;
  record: SourceRecord;
  duplicateIds: string[];
  grade: Grade;
  revision: Revision | null;
}

export interface CoreDataset {
  scenarioId: ScenarioId;
  homes: Map<string, CoreHome>;
  panels: Map<string, PanelResolution>;
  complaints: CoreComplaint[]; // canonical, sorted by id
  complaintsById: Map<string, CoreComplaint>;
  plmRecords: Record<Revision, SourceRecord>;
  design: Partial<Record<Revision, DesignRelease>>;
  /** Every source record known to this dataset, keyed `${sourceSystem}:${sourceId}`. */
  records: Map<string, SourceRecord>;
}

export function recordKey(sourceSystem: SourceSystem, sourceId: string): string {
  return `${sourceSystem}:${sourceId}`;
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

// Set per buildCore() call from the staged snapshots; falls back to the fixture table.
let asOfForBuild: Partial<Record<SourceSystem, string>> = {};
function fetchedAt(system: SourceSystem): string {
  return asOfForBuild[system] ?? SOURCE_FRESHNESS.find((s) => s.sourceSystem === system)!.lastSyncedAt;
}

function rec(system: SourceSystem, sourceId: string, url: string, version: number, summary: string): SourceRecord {
  return { sourceSystem: system, sourceId, url, version: `v${version}`, fetchedAt: fetchedAt(system), summary };
}

const crewById = new Map(CREWS.map((c) => [c.crewId, c]));

export function buildCore(raw: RawDataset): CoreDataset {
  asOfForBuild = raw.asOf ?? {};
  const records = new Map<string, SourceRecord>();
  const add = (r: SourceRecord) => {
    records.set(recordKey(r.sourceSystem, r.sourceId), r);
    return r;
  };

  // Arena PLM: released revisions, their parts lists and change orders; SolidWorks PDM drawings.
  const ARENA = 'https://arena.example.test';
  const plmByRecordId = new Map<string, RawPlmRevision>(raw.plmRevisions.map((p) => [p.recordId, p]));
  const plmRecords = {} as Record<Revision, SourceRecord>;
  const design: Partial<Record<Revision, DesignRelease>> = {};
  const ecoById = new Map((raw.plmChanges ?? []).map((c) => [c.ecoId, c]));
  const pdmFileById = new Map((raw.pdmFiles ?? []).map((f) => [f.fileId, f]));
  const pdmLinkByRelease = new Map((raw.pdmLinks ?? []).map((l) => [l.arenaRecordId, l]));
  for (const p of raw.plmRevisions) {
    const base = `${ARENA}/items/${p.item}/revisions/${p.revision}`;
    const release = add(
      rec(
        'plm',
        p.recordId,
        base,
        p.version,
        `Arena item ${p.item} rev ${p.revision}, ${p.status} by ${p.changeOrder}, effective ${p.effectiveFrom}${p.effectiveTo ? ` to ${p.effectiveTo}` : ' onward'}`,
      ),
    );
    plmRecords[p.revision] = release;
    const bom = add(
      rec(
        'plm',
        `${p.recordId}/BOM`,
        `${base}/bom`,
        p.version,
        `Arena parts list for ${p.item} rev ${p.revision}: ${p.bom.map((l) => `${l.partNumber} ${l.description} x${l.qty}`).join('; ')}`,
      ),
    );
    const eco = ecoById.get(p.changeOrder);
    const changeOrder = eco
      ? add(
          rec(
            'plm',
            eco.ecoId,
            `${ARENA}/changes/${eco.ecoId}`,
            eco.version,
            `Arena change ${eco.ecoId}: ${eco.item} rev ${eco.fromRevision} to ${eco.toRevision}, ${eco.status} ${eco.releasedAt}. ${eco.reason} Approved by ${eco.approvedBy.join(', ')}.`,
          ),
        )
      : null;
    const link = pdmLinkByRelease.get(p.recordId);
    const file = link ? pdmFileById.get(link.fileId) : undefined;
    const drawing =
      link && file
        ? {
            file: add(
              rec(
                'pdm',
                file.fileId,
                `https://pdm.example.test/vault/${p.item}/${file.fileName}?version=${file.fileVersion}`,
                file.version,
                `SolidWorks PDM drawing ${file.fileName} version ${file.fileVersion}, title-block revision ${file.revisionLabel}, state ${file.state}, checked in ${file.checkedInAt.slice(0, 10)}, checksum ${file.checksum} (sample metadata)`,
              ),
            ),
            link: add(
              rec(
                'pdm',
                link.linkId,
                `https://pdm.example.test/links/${link.linkId}`,
                link.version,
                `PDM link ${link.linkId}: ${file.fileName} version ${file.fileVersion} is the drawing for Arena ${link.arenaRecordId} (${link.changeOrder}), linked ${link.linkedAt.slice(0, 10)}`,
              ),
            ),
            fileName: file.fileName,
            fileVersion: file.fileVersion,
            state: file.state,
          }
        : null;
    design[p.revision] = {
      revision: p.revision,
      release,
      bom,
      changeOrder,
      changeOrderId: p.changeOrder,
      effectiveFrom: p.effectiveFrom,
      effectiveTo: p.effectiveTo,
      bomLines: p.bom.length,
      drawing,
    };
  }
  const plmEffectiveAt = (date: string): RawPlmRevision | null =>
    raw.plmRevisions.find((p) => p.effectiveFrom <= date && (p.effectiveTo === null || date <= p.effectiveTo)) ?? null;

  // Homes (Procore projects). lotAddress is used for matching only, never stored.
  const homes = new Map<string, CoreHome>();
  const homeByContract = new Map<string, string>();
  const homeByAddress = new Map<string, string>();
  const projectRecords = new Map<string, SourceRecord>();
  for (const p of raw.procoreProjects) {
    const crew = crewById.get(p.crewId)!;
    homes.set(p.projectId, { homeId: p.projectId, crewId: crew.crewId, crewName: crew.crewName, region: crew.region, buildDate: p.buildDate });
    homeByContract.set(p.contractId, p.projectId);
    homeByAddress.set(normalizeAddress(p.lotAddress), p.projectId);
    projectRecords.set(
      p.projectId,
      add(
        rec(
          'procore',
          p.projectId,
          `https://procore.example.test/projects/${p.projectId}`,
          p.version,
          `Procore project ${p.projectId}, ${crew.crewName} (${crew.region}), panel build date ${p.buildDate ?? 'not recorded'}`,
        ),
      ),
    );
  }

  // Installs, builds, field changes
  const installByHome = new Map<string, RawProcoreInstall>(raw.procoreInstalls.map((i) => [i.projectId, i]));
  const buildBySerial = new Map<string, RawNetsuiteBuild>(raw.netsuiteBuilds.map((b) => [b.serial, b]));
  const changesBySerial = new Map<string, RawProcoreChangeEvent[]>();
  for (const ce of raw.procoreChangeEvents) changesBySerial.set(ce.serial, [...(changesBySerial.get(ce.serial) ?? []), ce]);
  const sheetsBySerial = new Map<string, RawSheetRow[]>();
  for (const r of raw.sheetRows) if (r.serial) sheetsBySerial.set(r.serial, [...(sheetsBySerial.get(r.serial) ?? []), r]);

  const panels = new Map<string, PanelResolution>();
  for (const home of homes.values()) {
    const ins = installByHome.get(home.homeId)!;
    const crew = crewById.get(ins.crewId)!;
    const installRecord = ins.serial
      ? add(
          rec(
            'procore',
            ins.installId,
            `https://procore.example.test/projects/${home.homeId}/installs/${ins.serial}`,
            ins.version,
            `Install record: ${ins.item} serial ${ins.serial}, ${ins.location}, ${crew.crewName} (${crew.region}), installed ${ins.installedAt.slice(0, 10)}`,
          ),
        )
      : null;

    let build: PanelResolution['build'] = null;
    let plm: PanelResolution['plm'] = null;
    let conflict: RevisionConflict | null = null;
    const fieldChanges: FieldChangeRef[] = [];

    if (ins.serial) {
      const b = buildBySerial.get(ins.serial);
      if (b) {
        build = {
          record: add(
            rec(
              'netsuite',
              b.buildId,
              `https://netsuite.example.test/builds/${b.buildId}`,
              b.version,
              `Assembly build ${b.buildId}: ${b.item} serial ${b.serial}, BOM rev ${b.bomRevision} consumed, built ${b.builtAt.slice(0, 10)}`,
            ),
          ),
          revision: b.bomRevision,
          builtAt: b.builtAt,
        };
        const x = raw.xref.find((m) => m.netsuiteItem === b.item && m.netsuiteRevision === b.bomRevision);
        const p = x ? plmByRecordId.get(x.plmRecordId) : undefined;
        if (p) {
          plm = { record: plmRecords[p.revision], revision: p.revision, method: 'xref' };
          // The build must fall inside the release window of the revision it claims.
          const builtOn = b.builtAt.slice(0, 10);
          if (builtOn < p.effectiveFrom || (p.effectiveTo !== null && builtOn > p.effectiveTo)) {
            const actual = plmEffectiveAt(builtOn);
            conflict = {
              claimed: b.bomRevision,
              builtOn,
              releasedOnBuildDate: actual?.revision ?? null,
              reason:
                builtOn < p.effectiveFrom
                  ? `NetSuite says rev ${b.bomRevision} was built on ${builtOn}, but Arena released rev ${p.revision} on ${p.effectiveFrom} (${p.changeOrder}). On ${builtOn} the released revision was ${actual ? `rev ${actual.revision}` : 'none'}.`
                  : `NetSuite says rev ${b.bomRevision} was built on ${builtOn}, but Arena superseded rev ${p.revision} after ${p.effectiveTo}. On ${builtOn} the released revision was ${actual ? `rev ${actual.revision}` : 'none'}.`,
            };
          }
        }
      }
      for (const ce of changesBySerial.get(ins.serial) ?? []) {
        if (ce.createdAt > ins.installedAt && ce.altersPanelConfiguration) {
          fieldChanges.push({
            record: add(
              rec(
                'procore',
                ce.changeEventId,
                `https://procore.example.test/projects/${ce.projectId}/change-events/${ce.changeEventId}`,
                ce.version,
                `Change event ${ce.changeEventId}: ${ce.description} (${ce.createdAt.slice(0, 10)})`,
              ),
            ),
            at: ce.createdAt,
            description: ce.description,
          });
        }
      }
      for (const row of sheetsBySerial.get(ins.serial) ?? []) {
        if (row.loggedAt > ins.installedAt) {
          fieldChanges.push({
            record: add(
              rec(
                'sheets',
                `row-${row.row}`,
                `https://sheets.example.test/field-issues#${row.row}`,
                row.version,
                `Field-issue Sheet row ${row.row}: ${redactText(row.note)} (${row.loggedAt.slice(0, 10)})`,
              ),
            ),
            at: row.loggedAt,
            description: row.note,
          });
        }
      }
    } else if (home.buildDate) {
      const p = plmEffectiveAt(home.buildDate);
      if (p) plm = { record: plmRecords[p.revision], revision: p.revision, method: 'effectivity' };
    }

    let grade: PanelResolution['grade'];
    let revision: Revision | null = null;
    if (build && plm && plm.method === 'xref' && conflict) {
      grade = 'conflicting';
    } else if (build && plm && plm.method === 'xref') {
      revision = build.revision;
      grade = fieldChanges.length > 0 ? 'modified' : 'verified';
    } else if (plm && plm.method === 'effectivity') {
      grade = 'inferred';
      revision = plm.revision;
    } else {
      grade = 'unknown';
    }

    panels.set(home.homeId, {
      homeId: home.homeId,
      projectRecord: projectRecords.get(home.homeId)!,
      install: { record: installRecord, serial: ins.serial, location: ins.location, installedAt: ins.installedAt },
      build,
      plm,
      conflict,
      fieldChanges,
      fieldSourcesChecked: ['procore', 'sheets'],
      grade,
      revision,
    });
  }

  // Complaints: filter to leak category, link to a home, dedupe, redact.
  const canonical: CoreComplaint[] = [];
  const canonicalByHomeDay = new Map<string, CoreComplaint>();
  const sorted = raw.complaints.slice().sort((a, b) => (a.caseId < b.caseId ? -1 : 1));
  for (const c of sorted) {
    if (c.category !== 'wall_panel_leak') continue;
    const { homeId, method, confidence } = linkComplaint(c, homeByContract, homeByAddress);
    const dayKey = homeId ? `${homeId}|${c.receivedAt.slice(0, 10)}` : null;
    const existing = dayKey ? canonicalByHomeDay.get(dayKey) : undefined;
    if (existing) {
      existing.duplicateIds.push(c.caseId);
      continue;
    }
    const textRedacted = redactText(c.body, [c.customerName]);
    const panel = homeId ? panels.get(homeId)! : null;
    const core: CoreComplaint = {
      id: c.caseId,
      receivedAt: c.receivedAt,
      category: 'wall_panel_leak',
      textRedacted,
      homeId,
      linkMethod: method,
      linkConfidence: confidence,
      record: add(
        rec('complaints', c.caseId, `https://complaints.example.test/cases/${c.caseId}`, c.version, `Complaint ${c.caseId} (${c.channel}), received ${c.receivedAt.slice(0, 10)}: ${textRedacted}`),
      ),
      duplicateIds: [],
      grade: panel ? panel.grade : 'unknown',
      revision: panel ? panel.revision : null,
    };
    canonical.push(core);
    if (dayKey) canonicalByHomeDay.set(dayKey, core);
  }

  return {
    scenarioId: raw.scenarioId,
    homes,
    panels,
    complaints: canonical,
    complaintsById: new Map(canonical.map((c) => [c.id, c])),
    plmRecords,
    design,
    records,
  };
}

function linkComplaint(
  c: RawComplaint,
  byContract: Map<string, string>,
  byAddress: Map<string, string>,
): { homeId: string | null; method: CoreComplaint['linkMethod']; confidence: number | null } {
  if (c.contractId && byContract.has(c.contractId)) return { homeId: byContract.get(c.contractId)!, method: 'contract_id', confidence: 1 };
  const match = byAddress.get(normalizeAddress(c.serviceAddress));
  if (match) return { homeId: match, method: 'address_match', confidence: 0.92 };
  return { homeId: null, method: null, confidence: null };
}


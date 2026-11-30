# API contract: Veev leak-investigation demo

The source of truth for types is `shared/contract.ts`. This file covers endpoints, rules and the exact synthetic data. All data is synthetic. The design it implements is the Veev take-home submission, which is not included in this repository. Call the data layer the "master data layer (MDL)", never "Veev One".

## Runtime

- **Server:** Node + Express + TypeScript (run with `tsx`), port **3001**. All routes are under `/api`. JSON only.
- **Web:** React + Vite + TypeScript, port **5173**. Vite proxies `/api` to `http://localhost:3001`.
- **Packages:** each of `server/` and `web/` has its own `package.json` and `node_modules`. No npm workspaces. The root `package.json` only runs both.
- **Identity:** an optional `X-Demo-User` header; the default is `pm.alex`. The agent identity is always `agent:leak-investigator`.
- **Clock:** a fixed "now" of `2026-11-27T15:00:00Z`, so output is deterministic. Generated IDs are sequential.
- **Errors:** `{ "error": { "code": string, "message": string } }`, with 400 (bad body), 404 (unknown scenario, complaint or preview), 409 (rule blocks the action), 410 (expired preview).

## Endpoints

| Method | Path | Returns | Notes |
|---|---|---|---|
| GET | `/api/health` | `{ ok: true }` | |
| GET | `/api/scenarios` | `ScenarioSummary[]` | Two scenarios, in the order below |
| GET | `/api/scenarios/:id/investigation` | `Investigation` | `actor.mode = read_only_investigation`. Audit: `read_investigation` |
| GET | `/api/scenarios/:id/complaints?grade=&crewId=&revision=&offset=0&limit=50` | `ComplaintPage` | All filters optional. `limit` max 200. Sort by `id` ascending |
| GET | `/api/scenarios/:id/complaints/:complaintId/evidence` | `EvidenceChain` | Audit: `read_evidence` |
| POST | `/api/scenarios/:id/change-request-previews` | 201 `ChangeRequestPreview` | **409 `not_eligible`** unless `decision.outcome = engineering_review_candidate`. Audit allowed/denied |
| POST | `/api/change-requests` | 201 `ChangeRequestDraft` | Body `ConfirmBody`. 400 if `confirm !== true`. 404 unknown preview, 410 expired (10 min), **409 `preview_used`** if already confirmed. Re-checks eligibility. Audit `confirm_change_request` |
| GET | `/api/change-requests` | `ChangeRequestDraft[]` | |
| POST | `/api/scenarios/:id/field-ops-previews` | 201 `FieldOpsPreview` | **409 `not_eligible`** unless `decision.nextStep = field_ops_check` |
| POST | `/api/field-ops-requests` | 201 `FieldOpsRequest` | Same confirm rules as change requests |
| GET | `/api/field-ops-requests` | `FieldOpsRequest[]` | |
| GET | `/api/audit` | `AuditLog` | Newest first |
| POST | `/api/reset` | 204 | Clears drafts, requests, previews, audit; resets ID counters |

**The agent never approves or releases.** A confirmed change request is only a *draft* awaiting engineering triage. `nextSteps` lists:
- engineering triage;
- impact analysis;
- named approvers (requester ≠ approver);
- release in the PLM with effectivity;
- PLM → NetSuite release connection still to verify.

**Masking.** No endpoint ever returns a customer name, email, phone or address. Complaint text is already redacted, e.g. `[redacted-phone]`. `EvidenceChain.complaint.customer` is always the string `"[restricted]"`.

## Synthetic data spec (both sides must agree)

**Crews:**

| crewId | crewName | region |
|---|---|---|
| `crew-1` | Crew 1 | North |
| `crew-2` | Crew 2 | Central |
| `crew-3` | Crew 3 | South |

**Panel:** `WP-210` (wet-area wall panel). Revisions are `B` and `C`. PLM record IDs are `PLM-WP-210-B` and `PLM-WP-210-C`.

**Question:** "Search our customer complaints about wall-panel leaks and tell us what we should change in the design to avoid future complaints."

### Verified homes (installed revision verified, no field change)

| Scenario | Crew | Rev C leak / verified | Rev B leak / verified |
|---|---|---|---|
| `balanced-crews` | crew-1 | 14 / 60 | 3 / 70 |
| | crew-2 | 13 / 60 | 3 / 70 |
| | crew-3 | 14 / 60 | 3 / 70 |
| `one-crew-dominates` | crew-1 | 0 / 15 | 1 / 90 |
| | crew-2 | 1 / 15 | 1 / 90 |
| | crew-3 | 40 / 150 | 7 / 30 |

Both scenarios total **41 / 180 (rev C)** and **9 / 210 (rev B)**. The headline is identical; only the crew split differs.

### Complaints

Each scenario has 140 complaints (already deduplicated): 84 verified, 22 inferred, 9 modified, 25 unknown, 0 conflicting.
- The **84 verified** complaints come from the 50 leak homes. Each leak home has one complaint, and 34 of them have a second one.
- Verified complaints per crew:
  - `balanced-crews`: 28 / 27 / 29;
  - `one-crew-dominates`: 2 / 3 / 79.
- The **56 unverified** complaints each come from a distinct additional home that is **not** counted in the verified-home denominators. Per crew (crew-1 / crew-2 / crew-3):

| Scenario | inferred | modified | unknown |
|---|---|---|---|
| `balanced-crews` | 7 / 7 / 8 | 3 / 3 / 3 | 8 / 8 / 9 |
| `one-crew-dominates` | 9 / 8 / 5 | 1 / 1 / 7 | 10 / 9 / 6 |

**Complaint IDs** are `CMP-48001` upward, in a deterministic order. Include `CMP-48213` as a verified rev C complaint from crew-3 in both scenarios, with the text "Water stain spreading on the bathroom wall, near the shower. Call me at [redacted-phone]."

**Revision on unverified complaints:**
- *Inferred:* the revision effective at the home's build date. Give each crew's inferred complaints a plausible mix of B and C.
- *Modified:* the as-built revision, plus a field change.
- *Unknown:* `null`.

### Evidence chain per grade (6 links, in `LinkStep` order)

| Grade | complaint_to_home | home_to_installed_panel | panel_to_build_record | build_to_plm_revision | release_to_drawing | field_changes_after_install |
|---|---|---|---|---|---|---|
| verified | linked (contract ID) | linked (Procore install record, serial, crew, region, date) | linked (NetSuite build record, BOM rev consumed) | linked (xref mapping, build date inside the Arena release window) | linked (SolidWorks PDM drawing version linked to the Arena release) | none_found (Procore + Sheets checked) |
| inferred | linked | missing (no serial recorded) | missing | inferred (Arena effectivity at build date: intent, not proof) | linked (drawing for the inferred revision) | none_found |
| modified | linked | linked | linked | linked | linked | changed (Procore change event, e.g. membrane replaced) |
| unknown | linked (address match) | missing | missing | missing | missing | none_found |
| conflicting | linked | linked | linked | conflicting (build date outside the claimed revision's Arena release window) | missing (no single revision) | none_found |

A missing `release_to_drawing` link on its own never changes the grade. It's reported as a separate gap (`trace.status = drawing_missing`, `LinkCoverage.missingDrawingLink`). Each link carries `owner`, the role that should check a missing or conflicting link. Each record carries `proves`, one sentence on what it proves.

**Synthetic URLs:**
- `https://complaints.example.test/cases/<id>`
- `https://procore.example.test/projects/<homeId>/installs/<serial>`
- `https://netsuite.example.test/builds/<buildId>`
- `https://arena.example.test/items/WP-210/revisions/<B|C>` (plus `/bom`), `https://arena.example.test/changes/<ECO-…>`
- `https://pdm.example.test/vault/WP-210/WP-210.SLDDRW?version=<n>`, `https://pdm.example.test/links/<LINK-…>`
- `https://sheets.example.test/field-issues#<row>`

Serials look like `P-7731`, homes like `H-0001`, build records like `WO-10001`.

### Source freshness (now = 2026-11-27T15:00:00Z)

| Source | label | lastSyncedAt | target (min) | stale |
|---|---|---|---|---|
| complaints | Complaints system | 14:40Z | 60 | no |
| procore | Procore | 14:45Z | 60 | no |
| netsuite | NetSuite | 14:30Z | 60 | no |
| plm | Arena PLM | 14:20Z | 60 | no |
| pdm | SolidWorks PDM | 14:25Z | 60 | no |
| sheets | Field-issue Sheet | 12:10Z | 60 | **yes** |

## Checks (computed by the server, never by the model)

| # | id | Rule | Threshold |
|---|---|---|---|
| 1 | `coverage` | verified complaints / total complaints | ≥ 0.5 |
| 2 | `concentration` | max over crews and revisions of a crew's share of that revision's verified homes | ≤ 0.5 |
| 3 | `overlap` | number of crews with ≥ 20 verified homes on **both** revisions | ≥ 2 |
| 4 | `missing_like_verified` | total variation distance between the crew mix of verified complaints and the crew mix of unverified complaints | ≤ 0.2 |
| 5 | `gap_within_groups` | for every comparable crew, gap ≥ 0.5 × overall gap and > 0. Fails if there are no comparable crews | — |

Expected results:

| Check | balanced-crews | one-crew-dominates |
|---|---|---|
| coverage | 0.60 pass | 0.60 pass |
| concentration | 0.333 pass | 0.833 fail |
| overlap | 3 pass | 1 fail |
| missing_like_verified | ≈0.01 pass | ≈0.62 fail |
| gap_within_groups | 19.0 / 17.4 / 19.0 vs 9.25 pass | crew-3 3.3 fail |

The overall gap is (41/180 − 9/210) × 100 ≈ 18.49 points.

**Decision:**
- **All pass:** `engineering_review_candidate`, `candidateRevision: "C"`, `nextStep: draft_change_request`, `fieldOpsTarget: null`.
- **Otherwise:** `inconclusive`, `candidateRevision: null`, `nextStep: field_ops_check`. `fieldOpsTarget` is the crew with ≥ 20 verified homes in total that has the highest overall leak rate. In scenario 2 that is crew-3 (South), 47 leak homes of 180 verified.

## Narrative (deterministic template standing in for the model)

The narrative follows the plan's §5.3 PM text, with `[cN]` citation markers. Every marker must resolve to a `Citation` whose source is a record in the dataset. `citationCheck` reports that.

**`balanced-crews`:** leak complaints are higher in rev C homes, 23% vs 4%. The gap is about the same for all three crews, verified homes are spread evenly, and unverified complaints look like verified ones. Rev C is a candidate for engineering review. This shows association, not cause. 56 complaints have no verified revision.

**`one-crew-dominates`:**
- The rev C vs rev B comparison is inconclusive: 83% of verified rev C homes are Crew 3 (South), and most unverified complaints come from Crews 1 and 2.
- Within Crew 3, leak rates are similar on both revisions (27% vs 23%; only 30 rev B homes), so the overall gap may reflect which crews installed each revision.
- Field operations should check wall-panel installation on Crew 3 (South) homes. Recording panel serials on Crew 1 and 2 jobs would make a fair comparison possible.
- The agent is not naming rev C for engineering review.

Never phrase a finding as a judgment of a crew.

## Ask the investigation (added)

| Method | Path | Returns | Notes |
|---|---|---|---|
| GET | `/api/ask/status` | `AskStatus` | Says whether a model is configured. The identity is always simulated |
| GET | `/api/scenarios/:id/analytics` | `LinkCoverage` | Every complaint's evidence chain counted by step and link status: missing build links, missing or inferred revision links, example IDs. Read-only |
| POST | `/api/scenarios/:id/ask` | `AskReply` | Body `{ question, history? }`: question 1–500 chars; `history` is at most 6 earlier `{question, answer}` turns of this scenario's chat (answer = the earlier `renderedAnswer`, ≤ 4000 chars). History is context only: citations must come from records the tools return for this question, so a record named only in history is reported as unresolved. `followUp` is true when history was sent. 403 for a user who isn't a listed PM, 503 `model_unavailable` without credentials, 502/429 on model API errors. Audited as `ask_investigation` in read-only mode |

An evidence reply is an `AskAnswer`. Greetings, clarification and access-boundary replies return only `kind` and `renderedAnswer`. They carry no citations or action buttons. Common short messages are handled before a model call; model-assisted clarification or refusal uses server-owned reply text.

**What the model can call** (all read-only): `get_decision_checks`, `get_crew_breakdown`, `search_complaints`, and `get_complaint_evidence`.
- **Scope:** the scenario comes from the URL, never from tool input.
- **Data:** results come from the redacted serving layer only.

**What the model cannot change:**
- **Citations:** it cites records as `[[check:<id>]]`, `[[crew:<id>]]` or `[[complaint:<id>]]`. The server keeps only keys a tool returned in that request. Anything else is reported in `citationCheck.unresolved`.
- **Server-owned fields:** `evidenceGaps` and `serverDecision` are computed by the server.

**Follow-ups** reuse the existing leave-read-only → preview → confirm endpoints.

## Confirm rules and citation support (added)

**Confirming a preview.** The body is `{ previewId, scenarioId, confirm: true }`. The server checks, in order:
1. Unknown preview: 404.
2. Confirmed by anyone other than the preview's `createdBy`: 403 `not_preview_owner`.
3. Different scenario from the preview's: 409 `scenario_mismatch`.
4. Already confirmed: 200 with the **same** record and `Idempotent-Replay: true`. Retries and double-clicks never create a second record.
5. Expired: 410 `preview_expired`.
6. The scenario's `evidenceVersion` changed: 409 `evidence_changed`.
7. No longer eligible: 409 `not_eligible`.

Steps 3, 5 and 6 tell the user to review a fresh preview.

**Demo identity is simulated.** It comes from `X-Demo-User`. Only listed users (`pm.alex`, `pm.sam`) may create or confirm, or get 403 `unknown_demo_user`. `POST /api/demo/scenarios/:id/simulate-sync` simulates new source records arriving, which changes the evidence version.

**Ask AI citations** are written `[[recordKey|field]]`. Each `AskCitation` carries:
- `record`: the exact record as retrieved, with title, source, record ID, version, timestamp, URL, and all fields;
- `support`: the named field and its value as the excerpt, or `field_not_found` / `no_field_named`.

`AskAnswer.support` lists what's missing: citations to records no tool retrieved, fields that don't exist, citations with no field named, and percentages or "a of b" figures that appear in no retrieved record.

# Panel Review — leak investigation demo

Panel Review is a synthetic-data demo that helps a product manager decide who should investigate wall-panel leaks. Two scenarios have the same overall leak counts, 41 of 180 revision C homes and 9 of 210 revision B homes, but lead to different next steps.

## Run

From the repository root, with Node.js 24:

```bash
npm run setup
npm run dev
```

Open [localhost:5173](http://localhost:5173). The two investigation scenarios work without an AI key.

## Quick walkthrough

1. In **Investigation**, select **One crew dominates**. The app recommends a field-ops installation check. Open **View evidence** to see why.
2. Switch to **Crews balanced**. The overall counts are the same, and the result now calls for engineering review. Open the draft preview to see what would be sent for review.
3. With an OpenRouter key configured, open **Ask AI**, choose **Tell me about the complaints**, and use **View evidence** to check the numbers in the reply.
4. Follow one complaint back to its drawing. See [Trace one complaint to the design](#trace-one-complaint-to-the-design).

## Try the workspace

The sidebar has three parts. **Investigate** (Investigation, Complaints, Ask AI) comes first, then **Reporting** (Analytics). A smaller **Data and demo** section holds Sources, Activity and Demo controls. The simulated demo user and the **Appearance** setting (Light, Dark or System) are at the bottom.

Pick a **Demo scenario** at the top. Each one is explained in one sentence:
- **Crews balanced:** Investigation shows what we found, why it matters and what to do next. The next step is to preview and confirm a draft change request for rev C.
- **One crew dominates:** the next step is to preview and confirm a field-ops installation check for Crew 3. A change request isn't available.

**View evidence** opens a side panel with:
- how many complaints we could verify;
- one complaint followed back to its drawing (Procore → NetSuite → Arena PLM → SolidWorks PDM);
- the decision checks;
- the crew breakdown;
- the written report.

Every request still goes read-only → preview → explicit confirmation.

## Sources and sync

`npm run dev` starts three processes:
- **Mock source systems** on :3002, built from the existing fixtures. Each system has its own endpoint: `/complaints|procore|netsuite|plm|pdm|sheets/:scenario`. `plm` is a mock **Arena PLM** (released revisions, parts lists, change orders). `pdm` is a mock **SolidWorks PDM** (drawing file versions and the version linked to each Arena release). Both use sample metadata, with no CAD files or vendor accounts.
- **The API server** on :3001. It pulls each source over HTTP into raw staging, keeps the last good snapshot when a pull fails, and joins the snapshots into the redacted view the dashboard and Ask AI read.
- **The web app** on :5173.

The **Sources** page shows each source's last successful sync, record count, data-as-of time, and any error, with a **Sync now** button. **Demo controls** has these source simulations, plus **Reset demo**. They only take effect after Sync now:
1. **Design trace cases** for CMP-48213: a factory revision that conflicts with Arena, and a missing drawing link. See the next section.
2. **Missing NetSuite build:** remove build `WO-10332` (CMP-48213's panel P-7731), sync, and the evidence chain breaks. Restore it, sync, and the chain is verified again.
3. **Source outage:** make one source return 503, sync, and the app keeps that source's last good snapshot, showing its age and the error.

## Trace one complaint to the design

Complaint CMP-48213 is followed back through four systems. Each record has a link (synthetic `*.example.test`) and a sentence on what it proves:

| System | Record | What it proves |
|---|---|---|
| Procore | install `INS-…` | Panel serial P-7731 was installed in this home's bathroom wall |
| NetSuite | build `WO-…` | The factory built P-7731 against BOM rev C, and when |
| Arena PLM | `PLM-WP-210-C`, its parts list, change order `ECO-0412` | Rev C was the released design on the build date, with its parts and approvals |
| SolidWorks PDM | link `LINK-WP-210-C`, drawing `WP-210.SLDDRW@7` | The exact drawing file version released with rev C |

Walkthrough:
1. **Clean trace.** In **Investigation**, open **View evidence** → **Follow one complaint**. Every link reads *Linked*, and the result says the revision is verified and the drawing is linked.
2. **Conflicting revision.** In **Demo controls**, under *Factory revision doesn't match Arena*, press **Change the NetSuite record**, then **Sync now**. The NetSuite build now says rev C was built on 2025-02-18, before Arena released rev C on 2025-03-01. The trace shows:
   - which link disagrees: *Build revision to released design (Arena PLM)*, marked *Conflicting*, with both records;
   - why the revision can't be verified: the app can't tell which revision is in the wall;
   - who should check: manufacturing engineering, with the Arena change analyst.

   The complaint counts as *conflicting* and is left out of the rates until the records agree.
3. **Missing drawing link only.** Undo the conflict, then press **Remove the PDM link** and **Sync now**. NetSuite and Arena still agree, so the complaint stays verified, and the rates and decision don't change. The drawing link appears as its own gap, and design engineering is named to relink it. **Analytics** counts these under *Drawing link missing*.
4. **Ask AI.** Ask **Trace CMP-48213 back to its drawing**. The reply is a few sentences: whether the revision is verified, which link disagrees or is missing, and who should check. **View evidence** → the complaint record → **Open the full evidence chain** shows every record.

Undo each case and **Sync now** to return to the clean trace. The investigation stays read-only. Engineering approval still happens only through the existing draft change request → preview → confirm flow, and in the PLM after that.

## Analytics

All counts come from the synthetic fixtures, and the page says so.
- **Evidence quality:**
  - verified revision coverage against the 50% checkpoint;
  - complaints missing a build link or a revision link, with example IDs that open the evidence chain;
  - where each step of the chain breaks;
  - when each source last synced.
- **Same leak rates, different decisions:**
  - Pick a scenario card; this also switches the app's scenario.
  - The bubble chart puts each crew's share of verified rev C homes on x and its rev C − rev B gap on y. Bubble area is the crew's verified homes.
  - Hover or Tab to a bubble for its tooltip. Click it, press Enter, or use the crew chips to see exact counts.
  - **Table** shows the same data as rows.
- **What a pilot would measure:**
  - baseline, target and method for three KPIs: time to answer, verified revision coverage, and Sheet reconciliation time;
  - an ROI calculator whose inputs are labelled as assumptions, never Veev results.

## Theme

Use **Appearance** at the bottom of the left sidebar (Light / Dark / System). It stays available as icons when the sidebar is collapsed. Your choice is remembered in this browser; System follows the OS. Colors are based on Veev's public palette (see `web/src/theme.css`).

## Ask AI

The **Ask AI** page is a chat about the selected scenario. Try **Tell me about the complaints**: the reply is a few plain sentences with the real counts. Small numbers in the reply mark the records it relies on. If a source failed to sync, or too few complaints can be verified, the reply says so in a note. **View evidence** under each reply opens a side panel with the counts, supporting records, gaps, sources and the read-only lookups used. Closing it returns you to the conversation. The model chooses which read-only tools to call: decision checks, crew breakdown, complaint search, and complaint evidence.
- **Follow-ups:** they send up to 6 earlier turns as context. The model must look records up again before citing them.
- **One conversation per scenario.** **New conversation** clears it.
- **Citations:** chips sit inline in the claim they support. Server evidence cards sit beside it. Tool details are under **How this answer was produced**.
- **Opening a citation:** a complaint opens its evidence chain over the chat. A check or crew jumps to that row in Investigation, and **Back to your Ask AI answer** returns you to the same answer, focused.
- **Server-owned:** rates, checks and the allowed next action come from the server. The action button opens the usual preview-and-confirm flow.
- **Identity:** simulated (`pm.alex`).

**Setup (OpenRouter, Claude Haiku 5.5):**
1. Create `.env` at the repository root using `.env.example` as a template. Git ignores `.env`.
2. Paste your key right after `OPENROUTER_API_KEY=`, with no quotes or spaces, then save.
3. Restart `npm run dev` from the repository root to load the key.

Until a key is set, Ask AI shows this setup message and its buttons are disabled.

`npm run e2e:ask` tests the page in a browser on separate ports (:3101 and :5273) with a scripted test model, so it needs no key. Those answers are labelled "not live".

## Check

```bash
npm run typecheck   # server + web
npm test            # server unit and API tests (vitest)
npm run e2e         # both scenarios in a real browser (Playwright); starts the app if it isn't running
npm run e2e:ask     # Ask panel: both questions x both scenarios, scripted model, separate ports
```

## What's real and what's a stand-in

- **Data layer:** the demo stores data in memory. The raw, core and serving layers model the proposed Postgres design, with synthetic personal data kept in raw staging.
- **AI:** the investigation summary is a deterministic template. Ask AI uses a live model when configured. The server computes the checks, controls which action can be taken, and verifies the figures in chat replies.
- **Demo scope:** the source systems, identities, IDs and links are simulated. Arena PLM and SolidWorks PDM are named because Veev's public job posting names them. The records here are invented sample metadata, not data from either product. Drafts stay in the demo.

## Development

Built with AI assistance from Claude Code and Codex.

## Layout

- `CONTRACT.md` and `shared/contract.ts`: the API contract both halves were built against.
- `server/`: Express + TypeScript API.
- `web/`: React + Vite UI. `npm --prefix web run dev:mocks` runs it without the server.
- `e2e/`: Playwright tests for both scenarios.

## Hosted demo access

On Render, enter the configured `DEMO_PASSCODE` on the Panel Review welcome screen to open the workspace. Access lasts up to 12 hours or until the service restarts.

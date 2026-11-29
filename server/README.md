# Server: leak-investigation demo API

Node + Express + TypeScript, run with `tsx`. Serves `/api` on port 3001 (`PORT` overrides). Implements `../CONTRACT.md` with the types in `../shared/contract.ts`. All data is synthetic.

```
npm install
npm run dev        # tsx watch src/index.ts
npm start          # tsx src/index.ts
npm test           # vitest run
npm run typecheck  # tsc --noEmit (includes ../shared)
```

## No real database

Everything is generated in memory at first request and is deterministic. The modules mirror the master data layer (MDL) layers from the design:

| Module | Stands in for |
|---|---|
| `src/data/raw.ts` | `raw_*` staging: source-shaped records per system (complaints, Procore projects/installs/change events, NetSuite builds, PLM revisions, field-issue Sheet rows, xref). Raw complaints carry fake customer PII. |
| `src/data/core.ts` | `core` + `link_evidence`: redaction (names, phones, emails, addresses) on the way in, dedup, complaint→home→panel→build→PLM linking, field-change check, grade per complaint. No PII past this point. |
| `src/data/sources.ts` | Source freshness, relative to the fixed clock. |
| `src/serving/` | `serving` views: investigation (coverage, headline, crews, complaint mix), the 5 checks and decision (pure functions in `checks.ts`), complaint list, evidence chains. |
| `src/narrative.ts` | Deterministic template standing in for the model, plus `citationCheck`. |
| `src/actions.ts` | Separate change-request and field-ops sessions: preview → confirm. |
| `src/state.ts`, `src/audit.ts` | Previews, drafts, requests, append-only audit, ID counters. Cleared by `POST /api/reset`. |

## Clock and expiry

All returned timestamps use the fixed clock `2026-11-27T15:00:00Z` (so `expiresAt` is always `15:10:00Z` and audit `at` is always `15:00:00Z`; order audit by `id`). Preview expiry (410 after 10 minutes) is enforced on **real elapsed time** since the preview was created, so a preview left open for over 10 minutes really expires. Restarting the server clears all state.

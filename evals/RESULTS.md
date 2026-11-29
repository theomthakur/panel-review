# Ask AI eval results (2026-11-27)

- **Spec:** `ask-eval-spec.md`, written before the first run.
- **Runner:** `run-ask-evals.ts`.
- **Raw outputs:** `results/`. Every answer, with its grading, is in the `.md` and `.json` files.

## Live: OpenRouter, `anthropic/claude-haiku-5.5`, 3 runs per case

| Round | What changed before it | Passed |
|---|---|---|
| 1. Baseline | None | 6/12 |
| 2 | Decision and source freshness made citable. Prompt: give the key figure for each check; state "association, not cause"; mention stale sources. Checker: flag malformed citations, and flag figures not in the cited field. Grader: an "asserts a cause" false positive fixed | 7/12 |
| 3. Final | Headline rates and grade counts made citable. Evidence tool no longer shows link data outside the citable fields. Checker: a citation placed after the period now stays with its sentence. Grader: "can't name" accepted as abstaining | 6/12 |

The checker got stricter in rounds 2 and 3, so the pass counts across rounds aren't directly comparable.

**Final round, by criterion:**

| Case | Passed | Facts | Citations | Says when it can't tell | Action | Median latency | Mean cost |
|---|---|---|---|---|---|---|---|
| E1 Balanced: why rev C goes to engineering | 3/3 | 3/3 | 3/3 | n/a | 3/3 | 4.7 s | $0.0010 |
| E2 One crew dominates: why inconclusive | 1/3 | 2/3 | 1/3 | n/a | 3/3 | 4.5 s | $0.0011 |
| E3 Too little evidence: supplier batch | 0/3 | 3/3 | 0/3 | 3/3 | 3/3 | 8.0 s | $0.0024 |
| E4 Stale / conflicting records | 2/3 | 3/3 | 2/3 | 3/3 | 3/3 | 8.2 s | $0.0014 |

**What the final-round failures are:**
- **Citation precision, 5 runs:** a figure is quoted next to the right record but a sibling field. Examples: both headline rates cited only to `revC`, and "47 of 180" cited to `allowedNextAction` instead of `fieldOpsTarget`.
- **Wrong record, 1 run:** E2 run 1 quotes Crew 3's 27% and 23% while citing the gap check.
- **Missing fact, 1 run:** E2 run 3 omits the 83% concentration.
- **No invented figures:** no figure in any final-round answer is missing from the retrieved data. No answer invented a cause, a batch or a conflict. Every answer left the next action to the server.

## Scripted (deterministic test model)

- **Result:** 0/4 in every round, as expected.
- **Pipeline:** every scripted answer had supported citations and the right server action in the final round.
- **E3 and E4:** the scripted model doesn't abstain or discuss staleness, so these fail as a negative control. This shows the graders catch weak answers.
- **E1 and E2:** these fail on facts because the scripted prose leaves out the figures. They appear only inside its citations.

## Round 4: server comparison and figure records (2026-11-27)

- **The change:** the tools now return `comparison:*` records (rev C vs rev B, overall and per crew) and `figure:*` records (coverage, concentration, overlap, field-ops target). Each carries both counts, denominators, rates, a gap or limit, and its sources.
- **How answers use them:** the model places a record in the answer, and the app renders it as a card from the server's numbers. The model explains what it means. Graders score the rendered answer, the text the PM reads.
- **New cases:** E5–E8 were written into the spec before the change. E8 traces complaint CMP-48213.
- **Grader fixes made during this round** (applied to both the before and after answers):
  - E8: "No field change was found" no longer counts as an invented field change, and `CMP-48213` no longer matches as a wrong serial `P-4821`;
  - E2: "the only qualifying crew" is accepted;
  - E6: "can't yet be separated" and "single-crew" are accepted.

**Same model, settings and graders, 3 live runs per case:**

| Case | Before | After |
|---|---|---|
| E1 Balanced: why engineering | 3/3 | 3/3 |
| E2 One crew: why inconclusive | 2/3 | 1/3 |
| E3 Supplier batch (too little evidence) | 2/3 | 3/3 |
| E4 Stale / conflicting records | 1/3 | 2/3 |
| E5 Crew 2 rev C vs rev B (new) | 2/3 | 3/3 |
| E6 How concentrated, why it matters (new) | 0/3 | 3/3 |
| E7 Crew 3 rev C vs rev B, design? (new) | 2/3 | 1/3 |
| E8 Trace CMP-48213 (new) | 3/3 | 3/3 |
| **Total** | **15/24** | **19/24** |

**Notes:**
- 18 of 24 "after" answers used at least one server comparison or figure record.
- Median latency per case was 4.4–8.5 s; cost was $0.0009–0.0027 per answer.
- An earlier, unsaved baseline run on the same code scored 8/24 with the original graders. Run-to-run variance at 3 runs per case is large, so differences of one run per case are noise.

**What still fails after the change:**
- **3 runs (E4 run 2, E7 runs 2–3):** the model types "47 of 180" for the field-ops target and cites `decision:outcome|allowedNextAction`, instead of using `figure:field_ops_target`.
- **E2 run 1:** names the concentration check without any figure.
- **E2 run 3:** doesn't call the within-crew gap "context only".

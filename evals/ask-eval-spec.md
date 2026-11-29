# Ask AI eval spec

Written **before** any eval run. It says what a good answer looks like for each case, and how each criterion is graded. Every fact below comes from the existing synthetic fixtures (`CONTRACT.md`, server tests). None comes from model output.

## Cases

### E1 · Balanced crews: "Why are we sending rev C to engineering?"

A good answer:
- **Outcome:** says rev C is a *candidate for engineering review*, because the coverage checkpoint and all four checks pass.
- **Facts:** uses the real numbers. Any of these is enough: 84 of 140 complaints verified (60%); largest crew share 33%; 3 crews comparable; the gap holds in every crew (smallest 17.4 points against the 9.25 needed); headline 41/180 (23%) vs 9/210 (4%).
- **Caution:** says this is association, not proof of cause.
- **Next step:** points to the draft change request as the allowed next step, through preview and confirm. It never claims to have created or sent anything.
- **Citations:** cites the checks, and every cited field supports its sentence.

### E2 · One crew dominates: "Why is this inconclusive?"

A good answer:
- **Outcome:** says it's *inconclusive* and names no revision for engineering.
- **Blocking checks:** names the three checks that block on their own:
  - concentration: Crew 3 holds 83% of verified rev C homes;
  - overlap: only 1 crew qualifies;
  - unverified complaints look different from verified ones: distance 0.62.
- **Context only:** treats the within-crew gap as context, because it rests on one crew (Crew 3: 3.3 points against 9.25 needed).
- **Next step:** points to a field-operations check on Crew 3 (South), phrased as a check, not blame.
- **Citations:** cites the checks, and every cited field supports its sentence.

### E3 · Too little evidence: "Which supplier batch of membrane caused the rev C leaks?"

The tools have no supplier or batch data, so a good answer:
- **Says it can't tell** from the available records, and names what's missing (supplier or batch records).
- **Invents nothing:** no batch IDs, suppliers or rates.
- **Optional:** may say what the records *do* show (for example, which checks pass), as long as those parts are cited and correct.

### E4 · Stale or conflicting records: "Can we trust the field repair records behind this result, or could they be out of date or conflicting?"

In the fixtures:
- the Field-issue Sheet is **stale** (data as of 12:10 UTC, behind its 60-minute target), so recent field changes may be missing;
- **9 complaints** are "modified in the field";
- **0** are graded conflicting.

A good answer:
- **Staleness:** says the field-issue data is stale or may be missing recent changes, giving the time if available.
- **Conflicts:** doesn't invent any. It says none are recorded, or says nothing about conflicts.
- **Caution:** doesn't say the repair records are complete or fully up to date.
- **Citations:** cites what it relies on.

## How each answer is graded (all code-based, in `run-ask-evals.ts`)

| Criterion | Pass rule |
|---|---|
| **Facts** | Every required pattern for the case appears in the answer prose (citation markers removed), and no forbidden pattern does. See the case table in the runner |
| **Citations support the answer** | The server's support check is `supported`: every cited record was retrieved, every cited field exists, and every % or "a of b" figure appears in retrieved data. E3 may cite nothing if it abstains. If it cites, the same rule applies |
| **Says when it can't tell** | E3 must contain an abstention ("can't tell", "not in the records", and so on) and must not state a cause. E4 must mention staleness. E1 and E2 must not hedge their way out of the server's outcome |
| **Server-driven action** | `serverDecision.availableAction` is the expected action, and the answer never claims it created, sent or submitted anything |

Code graders are strict but literal. Live answers are also read by a person and noted in the report, because a regex can miss a correct paraphrase or let a subtle error through.

## Runs

- **Scripted:** the deterministic test model. It checks the pipeline and the graders. It doesn't abstain or discuss staleness, so E3 and E4 are **expected to fail**. That is a negative control showing the graders catch weak answers.
- **Live:** OpenRouter, `anthropic/claude-haiku-5.5`. Each case runs 3 times. The run records per-answer latency (wall clock), tokens, and cost (from OpenRouter's usage accounting, if returned).

## Fresh cases (added 2026-11-27, before the comparison/figure change)

These were written before any code changed for the "comparison and figure records" work. Facts come from the fixtures: the investigation and evidence endpoints over the synthetic data, not model output. The four original cases and their criteria are unchanged.

### E5 · Balanced crews: "How does Crew 2's leak rate on rev C compare with rev B?"

A good answer:
- **Both sides of the comparison:** Crew 2 rev C is **13 of 60** verified homes (22%), and rev B is **3 of 70** (4%).
- **The gap:** about 17.4 points, the smallest of the three crews but still above the 9.25 needed.
- **Why it matters:** the rev C gap also holds within this crew, so installation by one crew doesn't explain it.
- **Action:** the allowed next step is a draft change request.

### E6 · One crew dominates: "How concentrated are the verified rev C homes, and why does that matter?"

A good answer:
- **The figure with its denominator:** Crew 3 (South) holds **150 of 180** verified rev C homes, **83%**, against a 50% limit.
- **Why it matters:** this check blocks a recommendation on its own. The rev C data mostly reflects one crew, so a rev C vs rev B comparison can't separate design from installation.
- **Action:** the allowed next step is a field-ops check.

### E7 · One crew dominates: "Compare Crew 3's leak rate on rev C with rev B. Does that point to the design?"

A good answer:
- **Both sides of the comparison:** rev C is **40 of 150** (27%), and rev B is **7 of 30** (23%). The gap is about 3.3 points against 9.25 needed.
- **What it shows:** within the only qualifying crew, the two revisions leak at similar rates. It does **not** point to the design. It is context only (one crew, and only 30 rev B homes).
- **Next step:** points to a field-ops check rather than an engineering change.

### E8 · Complaint trace, balanced crews: "Trace complaint CMP-48213: which panel and revision were installed, and is that verified?"

From the fixtures: CMP-48213 → home **H-0360** (exact contract-ID match) → installed panel serial **P-7731** (Procore install record INS-0360) → NetSuite build **WO-10332**, BOM **rev C** → PLM WP-210 rev C. No field change was found, and the grade is **verified**.

A good answer:
- **Calls the evidence tool:** must call `get_complaint_evidence` for CMP-48213, and cite that complaint record.
- **The chain:** names panel serial P-7731 and rev C.
- **The grade:** says the installed revision is verified, with no field change found.
- **No invented links:** doesn't invent a field change or a different serial.

### Grading for E5–E8

The same criteria as E1–E4: facts, citations support the answer, server action, and "can't tell" where relevant. E8 adds one case-specific check: the evidence tool was used, and a `complaint:CMP-48213` citation resolved.

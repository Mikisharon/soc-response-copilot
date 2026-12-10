# Agent 4 — Response planner

**Type:** LLM, constrained (recorded with skill `soc-response-planner`) · **Input:** investigator output + enrichment + `config/actions.yaml` · **Output:** `AgentResult<PlannerOutput>`

## Job
1. Propose the **smallest set of actions** that contains the threat, ordered by priority (contain → eradicate → recover).
2. Use **only** catalog action IDs, with parameters referencing real entities.
3. For each action: one-sentence rationale, evidence IDs, confidence (high / medium / low).
4. In `notDoing`, list plausible actions deliberately **not** proposed and why (e.g. "Not isolating FS-01: read-only on the share contains the damage without taking the server down for everyone").
5. If the investigator verdict is false_positive: propose only `case.add_note` and `case.close_false_positive`.

## What the planner does NOT know
The autonomy level and the policy. Recommendations must not change based on who will approve. (Decision D5.)

## Guardrails (code, before the policy gate)
- GR1: unknown action ID or invalid params → action dropped, warning recorded, counted in evaluation.
- GR2: missing or unknown evidence IDs → action dropped.
- GR3 is applied later by the policy gate (confidence cap).

## Acceptance
- Outputs for all four scenarios match the required actions in `docs/scenarios.md` and contain no forbidden actions.
- INC-1003 `notDoing` explains why FS-01 isn't isolated.

---
**Why this matters:** constraining the model to a catalog turns open-ended generation into a choice from safe, auditable options. The `notDoing` list shows proportionate thinking, which is what analysts trust.

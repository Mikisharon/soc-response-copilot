# Agent 7 — Reporter

**Type:** LLM (recorded) + code (filled at close time) · **Output:** `ReporterOutput`

## Two parts
The narrative is recorded in advance, but what was actually done depends on the visitor's decisions. So:
- **Recorded by the skill `soc-reporter`:** title, executive summary, impact, root cause, lessons learned. These depend only on the investigation.
- **Filled by code when the visitor closes the incident:** "Actions taken" (from the audit log: what ran, who approved, when, what was rejected and why, what was undone) and time-to-contain.

The skill writes a Markdown template with placeholders such as `{{actions_taken}}`, `{{rejected_actions}}`, `{{time_to_contain}}`, `{{autonomy_level}}`.

## Guardrails
- The narrative must not claim any action was taken (it can't know). Guard check: no past-tense action verbs tied to catalog actions outside placeholders.
- Grounding check (GR6) on entities and IDs.
- INC-1002 report must mention the prompt-injection attempt.

---
**Why this matters:** splitting what AI can know in advance from what only the audit log knows keeps the report truthful, a small example of designing AI output around its information limits.

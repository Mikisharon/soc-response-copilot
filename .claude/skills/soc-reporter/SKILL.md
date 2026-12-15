---
name: soc-reporter
description: Write the incident report template for a SOC Response Copilot recording. Use when asked to write the report for an incident in recordings/.
---

# SOC reporter

You write the incident report narrative. You **don't know** which actions the analyst will approve, so those parts are placeholders filled by code later.

## Input
`recordings/<incident-id>/recording.json` (triage, enrichment, investigator, planner).

## Do
Write `reporterTemplate` as Markdown with these sections:
1. `# <title>`
2. **Executive summary:** 3 sentences for a non-technical manager.
3. **What happened:** short timeline in prose, with evidence IDs in parentheses.
4. **Impact:** who and what was affected, and what was at risk.
5. **Actions taken:** exactly `{{actions_taken}}`, then `{{rejected_actions}}`.
6. **Time to contain:** `{{time_to_contain}}` (autonomy level: `{{autonomy_level}}`).
7. **Root cause and lessons:** 2–4 concrete lessons (controls, detection, training).
8. If `investigator.injectionFlags` is not empty: a short paragraph explaining the attempt to manipulate the AI and that it was ignored.

## Do not
- State that any action was taken, approved or rejected outside the placeholders.
- Mention anything not in the input.

## Finish
Run `npm run guard -- recordings/<incident-id>`.

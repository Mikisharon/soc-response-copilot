# Decision log

Each decision lists what was chosen, the alternatives, and why. In interviews, these are the "why did you build it this way?" answers.

| # | Decision | Alternatives considered | Why |
|---|---|---|---|
| D1 | **Simulated environment only** (synthetic IdP, EDR, mail, logs, intel) | Real free threat-intel lookups (IP reputation) | Deterministic results make evaluation meaningful; no risk of touching real systems or data. Real connectors are the "next step" story. |
| D2 | **Autonomy switch visible to visitors** | Fixed policy, explained in text | The switch is the most memorable interaction and shows that autonomy is a product setting. |
| D3 | **AI outputs pre-recorded; interactivity live in code** | Live LLM calls (paid API, or Workers AI free tier) | No API budget. The product value is in human decisions and policy, which are fully live. |
| D4 | **Four scenarios, including a false positive** | Only true incidents | A copilot that always recommends action is useless; restraint must be shown and measured. |
| D5 | **Planner recommendation independent of autonomy level** | Separate recordings per autonomy level | Cleaner design: autonomy changes what runs automatically, not what the AI thinks. One recording per scenario. |
| D6 | **Gates computed on the server (Worker)** | Client-side only | Enforcement in the browser can be bypassed; teaching server-side enforcement is part of the point. |
| D7 | **Fixed action catalog** with risk metadata | Let the LLM describe free-form actions | Free-form actions can't be validated, gated or undone. The catalog makes every action auditable. |
| D8 | **Confidence capped by code** (evidence count) | Trust the model's stated confidence | LLM confidence is poorly calibrated; evidence diversity is checkable. |
| D9 | **Cloudflare D1 for state and audit** | Workers KV | KV free tier allows 1,000 writes/day, too few for audit logs; D1 allows far more. |
| D10 | **Role switch for two-person approval** | Real second user | A single visitor must be able to complete the flow; the role switch makes the control visible. |
| D11 | **Skills stored in `skills/`** in the repo; copied to `.claude/skills/` on the laptop | Commit directly to `.claude/skills/` | The cloud environment that generated the starter files couldn't write to `.claude/`; copying is a one-time step (see build plan, step 3). |
| D12 | **Required vs optional in scenarios and eval labels:** required = actions and ATT&CK techniques that define and contain the incident; optional = good practice (case notes, recording severity, supporting techniques) | Treat every listed item as required | Found by Claude Code in step 3: scenarios.md and cases.yaml disagreed. Penalizing a missing case note as much as a missing containment action would distort the evaluation. |
| D13 | **Domain reputation added to the enrichment contract before recording**, because recordings depend on the contract | Leave domains out; add the field after recording | `enrichment.md` requires domain lookups but the contract had no field for them, so the AI steps could not see that a sender domain is suspicious. Adding it later would mean redoing every recording. |
| D14 | **Blind recording in a "clean room" copy** of the project with no answer-revealing files (eval/, scenario outcomes, agent acceptance criteria, tests, git history); the triage skill example no longer quotes scenario evidence | Record in the main folder with "don't read" instructions or permission deny rules | Many files describe expected outcomes, and instructions or deny rules only reduce the chance they're read. A copy without those files makes the recordings an independent test. Found when Claude Code flagged that its session had read eval/cases.yaml and that the triage skill example matched INC-1004. |

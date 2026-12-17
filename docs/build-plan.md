# Build plan

Each step has: the **prompt** to give Claude Code, how to **verify** it yourself, the **PM lesson**, and a line on **how to present** it. Commit and push after every step that passes its tests:
```
npm test
git add .
git status
git commit -m "<step>: <what you did>"
git push
```

---

## Step 3 — Repo setup and core library

**Before the prompt (one time, in CMD on the laptop):**
```
cd C:\Users\mikis
git clone https://github.com/Mikisharon/soc-response-copilot.git
cd soc-response-copilot
xcopy skills .claude\skills /E /I
```
The last line copies the four AI skills to where Claude Code looks for them. Commit the `.claude` folder in the same step.

**Prompt:**
> Read CLAUDE.md, docs/PRD.md, docs/contracts.md and docs/approval-policy.md. Set up the npm workspaces monorepo with TypeScript, Vitest and zod. Implement packages/core/src/contracts.ts exactly as in contracts.md, and loaders that read and validate config/actions.yaml and config/policy.yaml. Then implement packages/core/src/policy.ts — the `decide(action, context, level)` function — exactly as specified, with unit tests generated from every `gates` entry and `policy_edge_cases` entry in eval/cases.yaml. Add `npm run eval:policy`. No agents, Worker or UI yet.

**Verify:** `npm test` and `npm run eval:policy` both pass. Open `approval-policy.md` and check three rows of the expected-gates table against the test output yourself.

**PM lesson:** build the riskiest, most important logic first, and make it testable. Here that's the policy, not the AI.

**Present it:** *"The first thing I built wasn't the AI. It was the permission policy, with tests for every action at every autonomy level."*

---

## Step 4 — Simulated environment and scenario data

**Prompt:**
> Implement the simulated systems in packages/core/src/sim/ per docs/simulated-environment.md, with read and write functions and undo tokens. Create data/environment.json (Northwind Labs, ~40 users and hosts, including the named scenario entities) and data/incidents/INC-1001..1004.json per docs/scenarios.md, using the exact evidence IDs listed, plus 5–10 benign noise events per incident. Mark attacker-controllable fields in `untrustedFields`. Add tests that every evidence ID in scenarios.md exists in the data and that all IPs and domains follow the synthetic-data rules.

**Verify:** open `data/incidents/INC-1002.json` and find the injection text in the subject field, listed under `untrustedFields`.

**PM lesson:** test data is product design. Noise events, decoys and the false positive decide whether the demo proves anything.

**Present it:** *"I designed four scenarios, each testing a different judgment, including one where the right answer is to do nothing."*

---

## Step 5 — Agents and recordings

**Prompt (5a, code agents and tooling):**
> Implement triage rules (Part A of docs/agents/triage.md) and the enrichment agent per docs/agents/enrichment.md. Implement guardrails.ts (GR1, GR2, GR5 pattern check, GR6 grounding, reporter past-tense check) and CLI commands: `record <incident>` (writes recordings/<incident>/input.json with untrusted fields wrapped per docs/agents/investigator.md, and recording.json with code parts filled), `guard <dir>`, and `publish-recordings`. Tests for each guardrail with passing and failing examples.

**Then in Claude Code (5b, AI steps), for each incident:**
```
npm run record -- INC-1001
```
> Use the soc-triage, soc-investigator, soc-response-planner and soc-reporter skills, in that order, on recordings/INC-1001.

**Verify:** `npm run guard -- recordings/INC-1002` passes and `injectionFlags` is not empty. Read the INC-1004 recording: is the benign hypothesis "likely"? Does the planner propose only the note and the close?

**PM lesson:** split every agent into what code must guarantee and what the model may judge.

**Present it:** *"Seven agents: three are pure code, four are AI, and every AI output passes automated checks before it can be shown."*

---

## Step 6 — Executor, approvals and the Worker

**Before the prompt:**
```
cd packages\worker
npx wrangler d1 create soc-copilot
```
Copy the printed `database_id` into the Worker config when Claude Code creates it.

**Prompt:**
> Implement packages/core/src/executor.ts per docs/executor.md with tests. Then build the Cloudflare Worker per PRD §8: session creation (copies the environment into D1 per session), incidents, investigate (replays the recording with realistic per-agent delays as a stream of agent results), decision (approve/reject/modify with role, reason and typed confirmation), undo, autonomy (recomputes gates for pending actions and executes newly-auto ones), audit, and GET /api/health. Gates are always recomputed on the server. Add a daily cron trigger that deletes sessions older than 24 hours. Follow the API conventions in CLAUDE.md.

**Verify:** `npx wrangler dev`, then open `http://localhost:8787/api/health` in the browser and see `{"ok":true}`. Ask Claude Code for a curl script that walks INC-1003 end to end, including a two-person approval.

**PM lesson:** approvals enforced in the browser are theater. Trust comes from server-side enforcement plus an audit trail.

**Present it:** *"Even if someone tampers with the UI, the server refuses an action without the required approvals."*

---

## Step 7 — Evaluation and tuning

**Prompt:**
> Implement `npm run eval` per eval/README.md: score every recording against eval/cases.yaml, classify errors as critical/major/minor, compute the product metrics (approvals per incident per level, simulated time to contain, restraint), write eval/results/report.json, and exit non-zero on any critical error. Required items are scored; optional items (`actions_optional`, `techniques_optional`) are never penalized. Add a test that the required and optional actions and techniques in docs/scenarios.md match eval/cases.yaml.

**You do:** run it, read every failure, fix one thing at a time (skill instruction, catalog attribute or policy rule), and log each change in `eval/CHANGELOG.md`.

**PM lesson:** weight errors by harm. An automatic wrong action is far worse than an extra approval.

**Present it:** walk through one CHANGELOG line: what failed, what you changed, what improved.

---

## Step 8 — Web UI

**Prompt:**
> Build the web app per PRD §9 with Vite + React: incident queue (INC-1001 marked "Start here"), incident view with animated agent lanes, timeline with ATT&CK tags, entities panel that reflects executed actions, response plan with gate badges and hover explanations, role switch (Analyst / SOC Lead), autonomy switch with a "what changed" banner, typed confirmation dialog, audit log with undo, report page, How it works page (agent diagram + autonomy table), Evaluation page (reads eval/results/report.json). Label all AI-generated text. Follow the API conventions in CLAUDE.md. Use the frontend-design guidance; make it feel like a calm, professional SOC console, not a template.

**Verify:** run Worker and web locally; complete INC-1001 at Balanced, then INC-1003 at Balanced and again at Aggressive, and compare the audit logs.

**PM lesson:** an approval UI must make the decision fast: evidence, risk and reversibility in one row.

---

## Step 9 — Deploy
Same flow as the Dependency Risk Advisor (deploy Worker with D1, set `ALLOWED_ORIGINS`, GitHub Actions to Pages with `VITE_API_URL`). Before the first `npx wrangler deploy`, create the tables in the real database once: `npm run db:migrate:remote -w @soc/worker`. Repeat it whenever a new file is added under `packages/worker/migrations/`. Before making the repo public, run the secret checks from that project.

---

## Step 10 — Presentation kit
**Prompt (in this chat, not Claude Code):** ask for a 3-minute demo script, a one-slide architecture, and 10 likely interview questions with answers based on `docs/decisions.md` and the eval results.

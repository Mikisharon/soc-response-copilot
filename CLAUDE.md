# CLAUDE.md — SOC Response Copilot

Read `docs/PRD.md`, `docs/contracts.md` and `docs/approval-policy.md` before any change. Component behavior is specified in `docs/agents/*.md`, `docs/executor.md`, `docs/simulated-environment.md` and `docs/scenarios.md`; the spec wins over your assumptions. If a spec is ambiguous or contradictory, stop and say so instead of guessing.

## Stack
- TypeScript everywhere, Node 20+, npm workspaces.
- `packages/core` — contracts, simulated systems, triage rules, enrichment, policy gate, executor, guardrails. Pure functions; no I/O except through injected interfaces.
- `packages/cli` — `record`, `guard`, `publish-recordings`, `eval`, `eval:policy`.
- `packages/worker` — Cloudflare Worker (Wrangler) + D1. Sessions, simulated state, gates, executor, audit log.
- `web` — Vite + React + TypeScript, static build for GitHub Pages.
- Tests: Vitest. Libraries: `yaml`, `zod` (validation). Keep dependencies minimal.

## Layout
```
config/actions.yaml   config/policy.yaml        # single source of truth for actions and permissions
data/environment.json data/incidents/*.json     # simulated company and scenarios
recordings/<incident>/{input.json,recording.json}
packages/core/src/{contracts,policy,executor,guardrails,triage-rules,enrichment}.ts
packages/core/src/sim/{idp,mail,edr,fileserver,firewall,hr,intel}.ts
packages/cli/src/  packages/worker/src/  web/src/
eval/  docs/  skills/ (copied to .claude/skills/)
```

## Rules
1. **The policy gate and executor run on the server.** The web app may request actions; it never decides gates or executes.
2. Policy and executor are pure and deterministic. Never call an LLM from them.
3. The planner's output never depends on the autonomy level.
4. Only actions in `config/actions.yaml` may be proposed or executed. Never hard-code action lists elsewhere; read the catalog.
5. Changing `config/policy.yaml` or `config/actions.yaml` requires bumping its `version` and a line in `eval/CHANGELOG.md`.
6. Unknown data is `null`. Never fill gaps with guesses.
7. All data is synthetic: documentation IP ranges, `.example`/`.test` domains, fictional people.
8. Every state change produces exactly one audit event.
9. Tests run against fixtures, never the network. Run `npm test` before saying a step is done.
10. Work in small steps matching `docs/build-plan.md`.

## API conventions (lessons from the previous project)
- Every Worker route that changes state is POST; also provide `GET /api/health` returning `{"ok":true}` for quick browser checks.
- CORS: read allowed origins from `ALLOWED_ORIGINS` (comma-separated); always allow `http://localhost:5173` in development.
- Web: Vite `base` is `/soc-response-copilot/`; use a hash router so page refresh works on GitHub Pages; Worker URL from `VITE_API_URL`.

## AI steps
Triage, investigator, planner and reporter outputs are produced by the skills in `.claude/skills/` (copied from `skills/`). After any AI step, run `npm run guard -- recordings/<incident>`; never hand-edit around a guardrail failure.

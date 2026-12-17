# SOC Response Copilot

An AI copilot for security incident response that **investigates and proposes**, while a risk-based policy decides **what runs automatically, what needs an analyst, and what needs two**.

A portfolio project by Miki Sharon showing how to design agentic AI that takes real actions safely: autonomy as a per-action product setting, server-side approval gates, evidence-backed recommendations, and evaluation weighted by harm.

| Agent | Type | Job |
|---|---|---|
| Triage | Rules + AI | Category, severity, summary |
| Enrichment | Code | Facts about users, devices, IPs |
| Investigator | AI | Timeline, hypotheses, ATT&CK, injection flags |
| Response planner | AI (catalog-constrained) | Proportionate actions with evidence |
| Policy gate | Code | auto / approve / two-person / blocked |
| Executor | Code | Runs actions, audit log, undo |
| Reporter | AI + code | Incident report |

All data is synthetic (fictional company "Northwind Labs").

## Docs
- [Product requirements](docs/PRD.md) · [Decision log](docs/decisions.md)
- [Approval policy](docs/approval-policy.md) · [Action catalog](config/actions.yaml) · [Policy rules](config/policy.yaml)
- [Scenarios](docs/scenarios.md) · [Simulated environment](docs/simulated-environment.md) · [Contracts](docs/contracts.md)
- Agents: [Triage](docs/agents/triage.md) · [Enrichment](docs/agents/enrichment.md) · [Investigator](docs/agents/investigator.md) · [Planner](docs/agents/response-planner.md) · [Executor](docs/executor.md) · [Reporter](docs/agents/reporter.md)
- [Evaluation](eval/README.md) · [Build plan](docs/build-plan.md)

## Run it locally
```
npm install
npm run db:migrate:local -w @soc/worker   # once
cd packages/worker && npx wrangler dev     # API on http://localhost:8787
npm run dev:web                            # web app on http://localhost:5173/soc-response-copilot/
```
`npm run build:web` runs `npm run eval` first and bundles its report (and the catalog and policy) into the app, so the Evaluation and How it works pages also work on GitHub Pages. The build stops if the evaluation finds a critical error. Set `VITE_API_URL` to the deployed Worker for production builds.

## Status
Specs complete (step 2). Implementation in progress.

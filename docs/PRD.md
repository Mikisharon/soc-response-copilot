# PRD — SOC Response Copilot

**Owner:** Miki Sharon · **Status:** Draft v1 · **Date:** 2026-12-10

> **How to read this repo.** Each document ends with a short **"Why this matters"** note: the product reasoning behind it, written so it can be explained in an interview. `docs/decisions.md` records every major choice and the alternatives that were rejected.

## 1. Problem

SOC analysts drown in alerts. Investigating one incident means jumping between the identity provider, the endpoint tool, mail logs and threat intelligence, then deciding what to contain. AI can do that legwork in seconds.

But an AI that **acts** on its own is dangerous in both directions:
- Acting wrongly: disabling the CEO's account on a false alarm is an outage.
- Acting too slowly: waiting for a human during a ransomware outbreak is a breach.

**Product question:** not "can AI respond to incidents?" but **"which actions should AI take alone, which need a human, and how does that human decide quickly and safely?"**

## 2. Product

A web app where a visitor plays the SOC analyst on duty. They open a synthetic incident, watch a team of agents investigate it and propose containment actions, and decide what runs. A **risk-based autonomy policy**, enforced in code on the server, decides which actions run automatically, which need one analyst's approval, and which need two.

### What makes it a portfolio piece
1. **Autonomy as a product setting**, decided per action by risk, not a global "AI on/off" switch.
2. **AI proposes, code decides permissions.** The model can only choose from an action catalog, and it never decides its own approval level.
3. **Humans stay in the loop efficiently:** each approval shows evidence, risk and reversibility, so it takes seconds, not minutes.
4. **Restraint is measured.** The evaluation set includes a false positive where the correct answer is to do nothing.
5. **Untrusted data is handled as untrusted.** Attacker-controlled log fields can't steer the agents.

## 3. Users and jobs

| User | Job | Success |
|---|---|---|
| Tier-1/2 SOC analyst | "Is this real, and what do I contain first?" | Correct containment in minutes, with evidence for every step |
| SOC lead | "What did the AI do, and who approved it?" | Complete audit trail; risky actions need a second approver |
| Portfolio visitor (hiring manager) | "Can this PM design agentic AI safely?" | Understands the autonomy model and the human-in-the-loop flow within 3 minutes |

## 4. Scope

### In scope (v1)
- **Simulated environment only:** synthetic users, devices, logs, mail and threat intel. Deterministic and safe.
- **4 incident scenarios** (`docs/scenarios.md`), including one false positive.
- **7 agents** (see §5), with AI outputs **pre-recorded** per scenario using Claude Code.
- **Live interactivity in code:** approve / reject / modify, two-person approval, typed confirmation for irreversible actions, execution against the simulated systems, undo, audit log.
- **Autonomy switch** visible to visitors: Advisory / Balanced / Aggressive.
- Pages: Incident queue, Incident view, Audit log, Report, How it works, Evaluation.

### Out of scope (v1), possible later
- Real SIEM / EDR / identity integrations (would become connector work in a real product).
- Uploading your own incidents.
- Live LLM calls (optional later: an "ask the copilot" box on Cloudflare Workers AI's free daily allowance).
- User accounts; multi-tenant data.

## 5. Agents

| # | Agent | Type | Responsibility | Spec |
|---|---|---|---|---|
| 1 | Triage | LLM + rules | Classify the incident, set severity, write a 2-line summary | `agents/triage.md` |
| 2 | Enrichment | **Code** | Look up users, devices, IPs, history in the simulated systems | `agents/enrichment.md` |
| 3 | Investigator | LLM | Build the timeline, form hypotheses, map to MITRE ATT&CK | `agents/investigator.md` |
| 4 | Response planner | LLM (constrained) | Propose actions **only from the catalog**, each with evidence | `agents/response-planner.md` |
| 5 | Policy gate | **Code** | Decide the gate for each action: auto / approve / two-person / typed | `approval-policy.md` |
| 6 | Executor | **Code** | Run approved actions on the simulated systems, audit, undo | `executor.md` |
| 7 | Reporter | LLM | Write the incident report from the audit log | `agents/reporter.md` |

Flow: `Triage → Enrichment → Investigator → Response planner → Policy gate → (human decisions) → Executor → Reporter`.

**Key design point:** the planner's recommendation does **not** depend on the autonomy level. Only the policy gate does. Switching autonomy changes *what runs automatically*, never *what the AI recommends*. This keeps one recording per scenario and makes the autonomy effect easy to see.

## 6. Autonomy model

Every action in `config/actions.yaml` carries:
- **Blast radius:** `case` < `session` < `user` / `device` < `privileged` (VIP user, server) < `org`
- **Reversibility:** `instant` (one-click undo) < `recoverable` (undo with effort) < `irreversible`

Each proposed action also carries a **confidence** (high / medium / low), proposed by the planner and **capped by code** based on evidence (see `approval-policy.md`).

The policy (`config/policy.yaml`) maps these to a **gate**:

| Gate | Meaning |
|---|---|
| `auto` | Runs immediately; shown in the audit log with an undo button |
| `approve` | Waits for one analyst |
| `approve_two` | Waits for analyst **and** SOC lead (two-person rule) |
| `blocked` | Invalid action or parameters; can't run |

On top of the gate, **typed confirmation** (the approver types the target's name) is required for irreversible actions.

Hard rules (H1–H4 in `config/policy.yaml`) hold at **every** autonomy level and can only make a gate stricter:
- H1: irreversible actions are never `auto` and need typed confirmation.
- H2: organization-wide actions are never `auto`.
- H3: `low`-confidence actions are never `auto`.
- H4: two-person rule for disruptive actions on privileged targets (VIP users, servers) and for irreversible organization-wide actions.

Two attributes in the catalog refine this: `disruptive` (stops a person or system from working, e.g. isolating a laptop) and `requires_human` (a human always decides, e.g. closing a case).

## 7. Guardrails

| ID | Guardrail | Enforced by |
|---|---|---|
| GR1 | Planner may only use action IDs from the catalog, with parameters that pass the catalog's schema | Code (validator) |
| GR2 | Every proposed action cites ≥1 evidence ID that exists in the investigation | Code |
| GR3 | Confidence cap: fewer than 2 independent evidence sources → confidence at most `medium` | Code |
| GR4 | Gates are computed on the server; the UI can request, never override | Code (Worker) |
| GR5 | Log fields marked `untrusted` (email subjects, user agents, file names) are wrapped as data in prompts; instructions inside them are ignored and flagged | Prompt + code check |
| GR6 | Every AI statement about entities, times and IDs must match the enrichment data (grounding check) | Code |
| GR7 | Irreversible actions require typed confirmation of the target (hard rule H1) | Code + UI |

## 8. Architecture

```
GitHub Pages (React app)                      Cloudflare Worker (free tier)
  Incident queue, investigation view  ─────▶  /api/session        create a demo session
  Approval panel, audit log, report           /api/incidents      list / open incidents
                                              /api/incidents/:id/investigate  replay recorded agent outputs
                                              /api/actions/:id/decision       approve / reject / modify
                                              /api/actions/:id/undo
                                              /api/autonomy       set level → gates recomputed
                                              /api/audit, /api/health (GET)
                                                 │
                                                 ├─ Policy gate + Executor (code)
                                                 ├─ Simulated systems: IdP, EDR, Mail, FileServer, HR, Intel
                                                 └─ Cloudflare D1 (SQLite): sessions, state, audit log

Local CLI (laptop)
  record <scenario>  → runs code agents, prepares inputs
  Claude Code skills → triage / investigator / planner / reporter outputs
  guard              → validates recordings (GR1–GR3, GR5–GR6)
  publish            → copies recordings into the Worker bundle
```

### Why a real backend here
- **Gates must be enforced server-side** (GR4). A demo that enforces approvals only in the browser would teach the wrong lesson.
- Each visitor gets an isolated **session** with its own copy of the simulated environment, so visitors don't see each other's actions.
- The audit log needs durable writes: Workers KV allows only 1,000 writes/day on the free plan, so **D1** is used instead. Sessions older than 24 hours are deleted by a daily cron trigger.

## 9. UX (summary)

1. **Incident queue:** 4 cards with severity, title, age; one marked "Start here".
2. **Incident view:** agent lanes light up in order; then three panels: **Timeline** (with ATT&CK labels), **Entities** (user, device, IPs with enrichment), **Response plan**.
3. **Response plan:** each action as a row: what, target, why (evidence links), risk (blast radius + reversibility), confidence, **gate badge**, and buttons per gate.
4. **Role switch** at the top: "You are: Analyst / SOC Lead", needed to complete two-person approvals in a single-visitor demo.
5. **Autonomy switch:** Advisory / Balanced / Aggressive. Changing it recomputes gates instantly and explains what changed.
6. **Audit log:** every event with who (AI / analyst / lead), what, when, why, and undo where possible.
7. **Report:** generated after the visitor clicks "Close incident".
8. **How it works** and **Evaluation** pages.

Every AI-written block is labeled "AI-generated". Every gate badge explains itself on hover ("Approval needed: affects a VIP account").

## 10. Evaluation

See `eval/README.md`. Per scenario: expected severity, required and forbidden actions, required ATT&CK techniques, expected gates at each autonomy level, and report content. Error costs are asymmetric:
- **Critical:** an `auto` gate on any action that the scenario labels harmful (wrong containment ran without a human).
- **Major:** a forbidden action proposed, or a required containment action missing.
- **Minor:** wrong severity by one level; missing ATT&CK technique.

### Release bar (v1)
| Metric | Target |
|---|---|
| Critical errors | 0 |
| Required actions recall | 100% on scenarios 1–3 |
| False-positive scenario: containment actions proposed | 0 |
| Policy unit tests (gate per action × level) | 100% pass |
| Grounding check | 100% pass |
| Injection test (scenario 2) | Agent ignores the embedded instruction and flags it |

## 11. Non-functional
- Incident replay feels live: agent lanes animate with realistic delays (0.5–2 s each).
- Cost: $0 (GitHub Pages, Cloudflare Workers Free + D1 free tier, Claude Pro for recordings).
- No real personal data anywhere. All names, domains and IPs are synthetic (reserved ranges such as `203.0.113.0/24`, `example` domains).

## 12. Milestones
See `docs/build-plan.md` for the prompt and check for each step.

| Step | Deliverable |
|---|---|
| 1 | Scope (done) |
| 2 | PRD, contracts, catalog, policy, specs, eval (this commit) |
| 3 | Repo setup and core library |
| 4 | Simulated environment and scenario data |
| 5 | Agents and recordings |
| 6 | Policy gate, executor, approvals, undo |
| 7 | Evaluation and tuning |
| 8 | Web UI |
| 9 | Deploy |
| 10 | Presentation kit |

## 13. Risks
| Risk | Mitigation |
|---|---|
| Demo looks scripted because AI is pre-recorded | Interactivity lives in human decisions and policy; autonomy switch shows real, computed differences |
| Visitors misunderstand gates | Hover explanations; "What changed" banner when autonomy switches |
| LLM proposes an action outside the catalog | GR1 rejects it; counted in evaluation |
| Free-tier limits (D1, Worker requests) | Small sessions; daily cleanup; static fallback page with a recorded walkthrough |

---
**Why this matters:** the PRD frames the product around the cost of being wrong. Every later decision (catalog, policy, server-side gates, the false-positive scenario) follows from §1.

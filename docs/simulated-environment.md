# Simulated environment

A fictional company, **Northwind Labs** (≈40 employees, synthetic), with the systems a SOC would query and act on. Everything lives in `data/environment.json` (seed) and is copied into a **per-visitor session** in D1, so actions by one visitor never affect another.

## Systems and what they expose

| System | Read (used by Enrichment) | Write (used by Executor) |
|---|---|---|
| **IdP** (identity provider) | users, sign-ins, MFA events, sessions | revoke sessions, reset credentials, disable/enable account |
| **Mail** | messages, mailbox rules, gateway verdicts | remove/restore rule, block/unblock domain, purge message |
| **EDR** (endpoint) | hosts, processes, network connections, alerts | isolate/release host, kill process |
| **File server** | shares, file activity | set share read-only / read-write |
| **Firewall** | blocked IPs | block/unblock IP |
| **HR** | department, manager, travel notices | — |
| **Threat intel** | IP and domain reputation (simulated) | — |

Each system is a small module in `packages/core/src/sim/` with typed read functions and write functions. Write functions return the new state plus an `undo` token.

## Data rules
- Names and people are fictional; e-mail domain `northwind-labs.example`.
- External IPs use documentation ranges only: `203.0.113.0/24`, `198.51.100.0/24`, `192.0.2.0/24`.
- Attacker domains use `.example` or `.test` TLDs, never real domains.
- Times are relative to a fixed "now" (`2026-12-01T09:00:00Z`) so recordings never go stale.

## Seed contents (minimum)
| Entity | Purpose |
|---|---|
| `noa.cohen` (Accounts Payable) | Scenario 1 victim |
| `omer.shapiro` (Engineering), host `LT-0231` | Scenario 2 victim |
| `avi.mizrahi` (HR), host `WS-HR-07` | Scenario 3 source of encryption activity |
| `FS-01` (server), share `hr-share` | Scenario 3 target |
| `yael.bendavid` (VP Sales, **VIP**) | Scenario 4, legitimate traveler |
| ~35 other users and hosts | Realistic background, decoy entities, benign noise events |

The detailed log events per scenario are specified in `docs/scenarios.md` and generated in build step 4.

---
**Why this matters:** realistic, deterministic test data is a product asset. It makes the demo safe, the evaluation repeatable, and lets the executor really change state, so approvals have visible consequences.

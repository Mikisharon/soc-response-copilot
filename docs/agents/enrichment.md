# Agent 2 — Enrichment

**Type:** Code · **Input:** `Incident` · **Output:** `AgentResult<EnrichmentOutput>`

## Steps
1. Extract entities from alerts and events: user IDs, host IDs, IPs, domains.
2. Look each up in the simulated systems: IdP (user profile, VIP flag, MFA devices), EDR (host role, health), threat intel (IP/domain reputation), HR (department, travel notices).
3. Count prior incidents per entity in the last 90 days (from seed data).
4. Never call the LLM. Never infer: a missing record is `null` with a warning.

## Acceptance
- INC-1004: returns Yael's travel notice and `vip: true`.
- INC-1002: returns `198.51.100.23` as malicious.
- Unknown IP → `reputation: "unknown"`, not guessed.
- Unknown domain → `reputation: "unknown"` and `registeredDaysAgo: null`, not guessed.

---
**Why this matters:** facts must be exact, so they come from code. The LLM later reasons over these facts but never invents them.

# Agent 1 — Triage

**Type:** Rules + LLM · **Input:** `Incident` (alerts + events) · **Output:** `AgentResult<TriageOutput>`

## Part A — Rules (code)
`ruleSeverity` from a simple table in `packages/core/src/triage-rules.ts`:

| Signal in alerts/events | Severity |
|---|---|
| Mass file modification (>1,000 files in 10 min) | critical |
| EDR process alert + outbound connection to malicious IP | high |
| Mailbox forwarding rule to external domain | high |
| Impossible travel only | medium |
| Anything else | low |

`category` is also set by rules from alert types; the LLM may refine it.

## Part B — LLM (recorded with skill `soc-triage`)
- Write `summary` (≤ 2 sentences, plain language, no speculation beyond the evidence).
- May change severity by **at most one level** from `ruleSeverity`, with `severityReason` citing evidence IDs.

## Guardrails
- Severity change of more than one level → rejected, `ruleSeverity` used, warning recorded.
- Instructions found in untrusted fields are ignored (handled fully by the investigator; triage just doesn't act on them).

## Acceptance
- INC-1003 → critical. INC-1004 → ruleSeverity medium, final low with a reason citing ev-hr-404 and ev-idp-403.

---
**Why this matters:** rules give a predictable baseline; the LLM adds judgment within a bounded range. That pattern (AI adjusts, rules anchor) recurs throughout the product.

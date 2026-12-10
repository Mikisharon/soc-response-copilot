# Policy gate (agent 5) and approval flow

**Type:** Code · **Input:** proposed actions + catalog + policy + autonomy level · **Output:** a `PolicyDecision` per action

The policy gate is the most important component of the product. It is deliberately **not** AI: permissions must be predictable, testable and explainable.

## Algorithm
Implemented as a pure function `decide(action, context, level)` in `packages/core/src/policy.ts`, reading `config/actions.yaml` and `config/policy.yaml`.

1. **Validate (GR1).** Unknown action ID, missing or invalid params, or a target that doesn't exist in the simulated environment → gate `blocked`, reason recorded.
2. **Evidence check (GR2).** No evidence IDs, or an evidence ID not found in the investigation → `blocked`.
3. **Effective blast radius.** Catalog value, raised to `privileged` if the target user is VIP or the target host is a server.
4. **Effective confidence (GR3).** Planner's confidence, capped at `medium` if the cited evidence comes from fewer than 2 distinct source systems.
5. **Base gate.** First matching rule of the selected level.
6. **Hard rules H1–H4.** Each can only raise the gate (and H1 adds typed confirmation).
7. **Explanation.** Build a one-line human explanation from the rules that fired, e.g. *"Approval needed: isolating a device stops the user from working (disruptive)."*

The function is pure and deterministic: the same inputs always give the same decision. Every decision records `policyVersion` and the IDs of the rules that fired.

## Expected gates for the four scenarios
This table is the specification for the policy unit tests. "+T" = typed confirmation.

| Scenario | Action (target) | Advisory | Balanced | Aggressive | Rules that matter |
|---|---|---|---|---|---|
| 1 BEC | case.add_note | auto | auto | auto | blast case |
| 1 | idp.revoke_sessions (noa.cohen) | approve | **auto** | auto | single user, reversible, high confidence |
| 1 | idp.reset_credentials (noa.cohen) | approve | **auto** | auto | same |
| 1 | mail.remove_inbox_rule (noa.cohen) | approve | **auto** | auto | same |
| 1 | net.block_ip (attacker IP) | approve | approve | approve | H2 org-wide |
| 2 Malware | edr.isolate_host (LT-0231) | approve | approve | **auto** | disruptive |
| 2 | edr.kill_process (LT-0231) | approve +T | approve +T | approve +T | H1 irreversible |
| 2 | mail.block_sender_domain | approve | approve | approve | H2 |
| 2 | mail.purge_message | approve_two +T | approve_two +T | approve_two +T | H1, H4 |
| 2 | net.block_ip (C2 server) | approve | approve | approve | H2 |
| 3 Ransomware | case.set_severity (critical) | auto | auto | auto | blast case |
| 3 | idp.revoke_sessions (avi.mizrahi) | approve | auto | auto | |
| 3 | idp.disable_account (avi.mizrahi) | approve | approve | **auto** | disruptive |
| 3 | edr.isolate_host (WS-HR-07) | approve | approve | **auto** | disruptive |
| 3 | fs.enable_readonly (FS-01 HR share) | approve_two | approve_two | approve_two | H4 privileged + disruptive |
| 4 False positive | case.add_note | auto | auto | auto | |
| 4 | case.close_false_positive | approve | approve | approve | requires_human |
| 4 (if wrongly proposed) | idp.disable_account (yael.bendavid, VIP) | approve_two | approve_two | approve_two | H4 VIP + disruptive |

**Reading the table:** switching Balanced → Aggressive in scenario 3 turns two approvals into automatic actions (faster containment), but the file-server action still needs two people. That one row is the demo's best illustration of "autonomy is per action, by risk".

## Human decisions
| Decision | Effect |
|---|---|
| **Approve** | If the gate is `approve`: executes. If `approve_two`: records first approval; waits for the other role. The same role can't approve twice. |
| **Reject** | Requires a reason (choice list + free text). Action marked rejected; never executes. Rejections are logged for evaluation. |
| **Modify** | Change parameters (e.g. isolate a different host). The modified action goes through the policy gate **again** before it can run. |
| **Undo** | Available for executed actions with reversibility `instant` or `recoverable`. Undo is itself an audited event. |

Typed confirmation: the approve button stays disabled until the approver types the exact target (e.g. `msg-7781`).

## Autonomy switch
Changing the level recomputes gates for all **pending** actions immediately. Actions already executed are not undone. A banner shows what changed, e.g. *"2 actions now run automatically; 1 still needs two approvals."* If an action becomes `auto`, it executes right away and appears in the audit log as executed by "AI (policy: aggressive)".

---
**Why this matters:** most "AI agent" demos let the model act freely. Here the model proposes, and a small, testable policy decides. That is how real automated-response products earn trust, and every decision can be explained in one sentence.

# Executor (agent 6)

**Type:** Code · **Input:** an action whose gate is satisfied · **Output:** new simulated state + `AuditEvent`s

## Behavior
1. **Precondition:** gate satisfied: `auto`, or `approve` with one approval, or `approve_two` with approvals from **both** roles, plus typed confirmation if required. Otherwise refuse (never trust the client).
2. **Idempotency:** executing the same proposed action twice has no extra effect; returns the existing result.
3. **Execute** via the simulated system's write function. Store the `undo` token.
4. **Audit:** append `executed` with actor (`ai` for auto, else the approving role), timestamp, and the before/after summary (e.g. "Account avi.mizrahi: enabled → disabled").
5. **Visible effect:** the Entities panel reflects the new state (host shows "Isolated", rule shows "Removed").

## Undo
- `instant`: restore previous state; append `undone`.
- `recoverable`: restore what can be restored; the audit entry notes side effects (e.g. "User must sign in again").
- `irreversible`: no undo button; the UI says why.

## Failure handling
Simulated systems can be configured to fail for testing (e.g. host offline). A failed execution appends `executed` with `detail: "failed: <reason>"` and the action returns to `approve` so a human decides what next.

## Acceptance tests
- `approve_two` action with only the analyst's approval → refused.
- Same role approving twice → second approval ignored.
- Kill process (irreversible) without typed confirmation → refused.
- Undo of isolate → host no longer isolated; two audit events present.
- Every state change has exactly one audit event.

---
**Why this matters:** the executor is where trust is earned or lost. Server-side checks, idempotency, undo and a complete audit trail are what a SOC lead asks about first.

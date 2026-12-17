# Evaluation change log

| Date | Version | Change | Why | Critical | Major | Minor | Approvals/incident (balanced) |
|---|---|---|---|---|---|---|---|
| — | catalog-v1 · policy-v1 · skills-v1 | Initial | Baseline | — | — | — | — |
| 2026-12-15 | labels-v1.1 | Aligned scenarios.md with cases.yaml: case.add_note (INC-1001, INC-1004) and case.set_severity (INC-1003) optional; T1059.001 (INC-1002) and T1078 (INC-1003) optional techniques | Spec mismatch found by Claude Code in step 3 (decision D12) | — | — | — | — |
| 2026-12-17 | labels-v1.2 | Label fix: INC-1001 report mention "forwarding rule" also accepts "mailbox rule" or "inbox forwarding rule"; the scorer now takes a list of equivalent wordings for any `*_must_mention` entry | Baseline finding F3: the report said "a mailbox rule that sends invoice and payment emails to an outside address", which meets the intent; exact-text check was too strict | 0 → 0 | 1 → 1 | 2 → 1 | 2.75 → 2.75 |

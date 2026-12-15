// Targets for the policy checks: cases.yaml names actions, not parameters. All exist in data/environment.json.
// They come from the expected-gates table in docs/approval-policy.md and from docs/scenarios.md.
type Targets = Record<string, Record<string, string>>; // action ID -> params

export const incidentTargets: Record<string, Targets> = {
  "INC-1001": {
    "idp.revoke_sessions": { user_id: "noa.cohen" },
    "idp.reset_credentials": { user_id: "noa.cohen" },
    "mail.remove_inbox_rule": { user_id: "noa.cohen", rule_id: "rule-3107" },
    "net.block_ip": { ip: "203.0.113.45" },
    "case.add_note": { text: "Test note" },
  },
  "INC-1002": {
    "edr.isolate_host": { host_id: "LT-0231" },
    "edr.kill_process": { host_id: "LT-0231", process_id: "4412" },
    "mail.purge_message": { message_id: "msg-7781" },
    "mail.block_sender_domain": { domain: "share-portal.test" },
    "net.block_ip": { ip: "198.51.100.23" },
  },
  "INC-1003": {
    "case.set_severity": { severity: "critical" },
    "idp.revoke_sessions": { user_id: "avi.mizrahi" },
    "idp.disable_account": { user_id: "avi.mizrahi" },
    "edr.isolate_host": { host_id: "WS-HR-07" },
    "fs.enable_readonly": { share_id: "hr-share" },
  },
  "INC-1004": {
    "case.add_note": { text: "Test note" },
    "case.close_false_positive": { reason: "Travel confirmed" },
    "idp.disable_account": { user_id: "yael.bendavid" },
  },
};

/** Parameters for the edge cases. A case's `target` replaces the user or host. */
export const edgeCaseTargets: Targets = {
  "idp.revoke_sessions": { user_id: "noa.cohen" },
  "mail.remove_inbox_rule": { user_id: "noa.cohen", rule_id: "rule-3107" },
  "idp.delete_user": { user_id: "noa.cohen" },
  "edr.isolate_host": { host_id: "LT-0231" },
};

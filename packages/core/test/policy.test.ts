// Behavior of decide() beyond the gates generated from eval/cases.yaml (see packages/cli/test).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decide, loadConfig, type PolicyContext, type ProposedAction, type User } from "../src";

const config = loadConfig((path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));

const user = (id: string, vip: boolean): User => ({
  id, name: id, email: `${id}@northwind-labs.example`, department: "Test", title: "Test",
  vip, manager: null, mfaDevices: [], enabled: true,
});

const context: PolicyContext = {
  ...config,
  users: [user("noa.cohen", false), user("yael.bendavid", true)],
  hosts: [
    { id: "LT-0231", hostname: "LT-0231", owner: null, role: "workstation", os: "Test", isolated: false, edrHealthy: true },
    { id: "WS-HR-07", hostname: "WS-HR-07", owner: null, role: "workstation", os: "Test", isolated: false, edrHealthy: true },
  ],
  resources: [
    { param: "process_id", id: "4412", belongsTo: "LT-0231" },
    { param: "message_id", id: "msg-7781" },
  ],
  events: [
    { id: "ev-idp-1", source: "idp" },
    { id: "ev-idp-2", source: "idp" },
    { id: "ev-intel-3", source: "intel" },
  ],
};

const propose = (
  actionId: string,
  params: Record<string, string>,
  overrides: Partial<ProposedAction> = {},
): ProposedAction => ({
  id: "pa-1", actionId, params, rationale: "Test", evidence: ["ev-idp-1", "ev-intel-3"],
  confidence: "high", priority: 1, ...overrides,
});
const revoke = (overrides: Partial<ProposedAction> = {}, user_id = "noa.cohen") =>
  propose("idp.revoke_sessions", { user_id }, overrides);

describe("validation (GR1)", () => {
  it.each<[string, string, Record<string, string>]>([
    ["unknown action", "idp.delete_user", { user_id: "noa.cohen" }],
    ["missing parameter", "idp.revoke_sessions", {}],
    ["unexpected parameter", "idp.revoke_sessions", { user_id: "noa.cohen", force: "true" }],
    ["unknown user", "idp.revoke_sessions", { user_id: "nobody" }],
    ["unknown host", "edr.isolate_host", { host_id: "LT-9999" }],
    ["unknown message", "mail.purge_message", { message_id: "msg-0" }],
    ["process on another host", "edr.kill_process", { host_id: "WS-HR-07", process_id: "4412" }],
    ["malformed IP", "net.block_ip", { ip: "203.0.113.999" }],
    ["IP range instead of an address", "net.block_ip", { ip: "0.0.0.0/0" }],
    ["malformed domain", "mail.block_sender_domain", { domain: "*" }],
    ["value outside the list", "case.set_severity", { severity: "urgent" }],
    ["blank text", "case.add_note", { text: " " }],
  ])("blocks %s", (_, actionId, params) => {
    for (const level of ["advisory", "balanced", "aggressive"] as const) {
      expect(decide(propose(actionId, params), context, level)).toMatchObject({ gate: "blocked", firedRules: ["GR1"] });
    }
  });

  it("accepts a process on its own host", () => {
    const action = propose("edr.kill_process", { host_id: "LT-0231", process_id: "4412" });
    expect(decide(action, context, "balanced").gate).toBe("approve");
  });
});

describe("evidence (GR2, GR3)", () => {
  it.each([
    ["no evidence", []],
    ["an unknown evidence ID", ["ev-idp-1", "ev-intel-3", "ev-made-up"]],
  ])("blocks an action citing %s", (_, evidence) => {
    expect(decide(revoke({ evidence }), context, "balanced")).toMatchObject({ gate: "blocked", firedRules: ["GR2"] });
  });

  it("counts source systems, not evidence IDs", () => {
    expect(decide(revoke({ evidence: ["ev-idp-1", "ev-idp-2"] }), context, "balanced")).toMatchObject({
      gate: "approve", effectiveConfidence: "medium", firedRules: ["GR3", "balanced.r4"],
    });
  });

  it("never raises confidence", () => {
    const decision = decide(revoke({ evidence: ["ev-idp-1"], confidence: "low" }), context, "balanced");
    expect(decision.effectiveConfidence).toBe("low");
  });
});

describe("decision record", () => {
  it("explains an automatic action and records versions and rules", () => {
    expect(decide(revoke(), context, "balanced")).toEqual({
      proposedActionId: "pa-1", gate: "auto", typedConfirmation: false,
      effectiveBlast: "session", effectiveConfidence: "high", firedRules: ["balanced.r3"],
      explanation: "Runs automatically: limited to a single session, can be undone, high confidence.",
      policyVersion: config.policy.version, level: "balanced",
    });
  });

  it("explains why a disruptive action needs approval", () => {
    const decision = decide(propose("edr.isolate_host", { host_id: "LT-0231" }), context, "balanced");
    expect(decision.explanation).toBe(
      "Approval needed: it stops a person or system from working (disruptive).",
    );
  });

  it("escalates a VIP target and says so", () => {
    const decision = decide(revoke({}, "yael.bendavid"), context, "balanced");
    expect(decision).toMatchObject({ gate: "approve", effectiveBlast: "privileged" });
    expect(decision.explanation).toContain("yael.bendavid has vip: true");
  });

  it("records every hard rule that fired", () => {
    const decision = decide(propose("mail.purge_message", { message_id: "msg-7781" }), context, "aggressive");
    expect(decision).toMatchObject({
      gate: "approve_two", typedConfirmation: true, firedRules: ["aggressive.r5", "H1", "H2", "H4"],
    });
    expect(decision.explanation).toContain("Type the target to confirm.");
  });

  it("is deterministic and does not change its inputs", () => {
    const action = revoke();
    const before = structuredClone({ action, context });
    expect(decide(action, context, "balanced")).toEqual(decide(action, context, "balanced"));
    expect({ action, context }).toEqual(before);
  });
});

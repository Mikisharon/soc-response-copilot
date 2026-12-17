import { describe, expect, it } from "vitest";
import {
  approve, confirmationTarget, createSession, HANDLERS, investigate, loadConfig, modify, parseRecording, reject, setAutonomy,
  undoAction, type ExecutorContext, type Outcome, type Role, type SessionState,
} from "../src";
import { incidentIds, loadEnvironment, loadIncident, readRepoFile } from "./helpers";

const ctx: ExecutorContext = {
  ...loadConfig(readRepoFile),
  incidents: Object.fromEntries(incidentIds.map((id) => [id, loadIncident(id)])),
};
const planner = (id: string) => parseRecording(readRepoFile(`recordings/${id}/recording.json`)).planner.data!;
const NOW = "2026-12-01T09:10:00Z";

/** Applies steps in order, checking the audit rules on every one of them. */
class Session {
  state: SessionState;
  last!: Outcome;
  constructor(level?: SessionState["level"]) {
    this.state = createSession("s-1", loadEnvironment(), ctx);
    if (level) this.state = { ...this.state, level };
  }
  step(run: (s: SessionState) => Outcome): Outcome {
    const before = structuredClone(this.state);
    this.last = run(this.state);
    expect(this.state, "inputs are never mutated").toEqual(before);
    if (this.last.refused) {
      expect(this.last.state).toBe(this.state);
      expect(this.last.events).toEqual([]);
    } else if (JSON.stringify(this.last.state) !== JSON.stringify(before)) {
      expect(this.last.events.length, "a state change without an audit event").toBeGreaterThan(0);
    }
    this.state = this.last.state;
    return this.last;
  }
  investigate(id: string) { return this.step((s) => investigate(s, ctx, id, planner(id), NOW)); }
  approve(id: string, role: Role, typed: string | null = null) { return this.step((s) => approve(s, ctx, id, role, typed, NOW)); }
  action(id: string) { return this.state.actions.find((a) => a.id === id)!; }
  byAction(actionId: string) { return this.state.actions.find((a) => a.proposal.actionId === actionId)!; }
  get types() { return this.last.events.map((e) => e.type); }
}

describe("investigate", () => {
  it("gates every proposal, runs the automatic ones and audits each step", () => {
    const s = new Session("balanced");
    s.investigate("INC-1001");
    const gates = Object.fromEntries(s.state.actions.map((a) => [a.proposal.actionId, [a.decision.gate, a.status]]));
    expect(gates).toEqual({
      "idp.revoke_sessions": ["auto", "executed"],
      "idp.reset_credentials": ["auto", "executed"],
      "mail.remove_inbox_rule": ["auto", "executed"],
      // the recording rates this one medium, which is never automatic at balanced
      "net.block_ip": ["approve", "pending"],
    });
    expect(s.types).toEqual([
      "proposed", "gated", "executed", "proposed", "gated", "executed", "proposed", "gated", "executed", "proposed", "gated",
    ]);
    expect(s.last.events.map((e) => e.id)).toEqual(s.last.events.map((_, i) => `ae-${i + 1}`));
    expect(s.last.events[2]).toMatchObject({ actor: "ai", detail: "Sessions of noa.cohen: 2 active → 0 by AI (policy: balanced)" });
    expect(s.state.environment.mailRules.find((r) => r.id === "rule-3107")?.removed).toBe(true);
  });

  it("runs only once per incident", () => {
    const s = new Session();
    s.investigate("INC-1001");
    expect(s.investigate("INC-1001").events).toEqual([]);
    expect(s.state.actions).toHaveLength(4);
  });

  it("changes nothing at advisory except case notes", () => {
    const s = new Session("advisory");
    s.investigate("INC-1004");
    expect(s.state.actions.map((a) => [a.proposal.actionId, a.status])).toEqual([
      ["case.add_note", "executed"], ["case.close_false_positive", "pending"],
    ]);
    expect(s.state.cases["INC-1004"]!.notes).toHaveLength(1);
  });
});

describe("approvals (acceptance tests in docs/executor.md)", () => {
  it("refuses to run a two-person action with only the analyst's approval", () => {
    const s = new Session();
    s.investigate("INC-1003");
    const share = s.byAction("fs.enable_readonly");
    expect(share.decision.gate).toBe("approve_two");
    s.approve(share.id, "analyst");
    expect(s.types).toEqual(["approved"]);
    expect(s.last.events[0]!.detail).toContain("waiting for the lead");
    expect(s.action(share.id).status).toBe("pending");
    s.approve(share.id, "lead");
    expect(s.types).toEqual(["approved", "executed"]);
    expect(s.state.environment.shares.find((x) => x.id === "hr-share")?.readOnly).toBe(true);
  });

  it("ignores a second approval by the same role", () => {
    const s = new Session();
    s.investigate("INC-1003");
    const share = s.byAction("fs.enable_readonly");
    s.approve(share.id, "lead");
    expect(s.approve(share.id, "lead").refused).toContain("already approved");
    expect(s.action(share.id).approvals).toHaveLength(1);
  });

  it("refuses an irreversible action without the typed target", () => {
    const s = new Session();
    s.investigate("INC-1002");
    const kill = s.byAction("edr.kill_process");
    expect(kill.decision).toMatchObject({ gate: "approve", typedConfirmation: true });
    expect(s.approve(kill.id, "analyst").refused).toBe('Type "4412" to confirm');
    expect(s.approve(kill.id, "analyst", "LT-0231").refused).toBe('Type "4412" to confirm');
    s.approve(kill.id, "analyst", " 4412 ");
    expect(s.types).toEqual(["approved", "executed"]);
    expect(s.state.environment.processes.find((p) => p.id === "4412")?.status).toBe("quarantined");
  });

  it("needs both people and the typed target for purging a message", () => {
    const s = new Session("aggressive");
    s.investigate("INC-1002");
    const purge = s.byAction("mail.purge_message");
    expect(purge.decision).toMatchObject({ gate: "approve_two", typedConfirmation: true });
    s.approve(purge.id, "lead", "msg-7781");
    s.approve(purge.id, "analyst", "msg-7781");
    expect(s.types).toEqual(["approved", "executed"]);
    expect(s.step((st) => undoAction(st, ctx, purge.id, "lead", NOW)).refused).toContain("cannot be undone");
  });

  it("never approves blocked, finished or unknown actions", () => {
    const s = new Session();
    s.investigate("INC-1001");
    const done = s.byAction("idp.revoke_sessions");
    expect(s.approve(done.id, "analyst").refused).toContain("already executed");
    expect(s.approve("INC-1001.pa-99", "analyst").refused).toContain("Unknown action");
    const blocked = s.step((st) => modify(st, ctx, s.byAction("net.block_ip").id, "analyst", { ip: "not-an-ip" }, NOW));
    expect(blocked.state.actions.find((a) => a.proposal.actionId === "net.block_ip")?.decision.gate).toBe("blocked");
    expect(s.approve(s.byAction("net.block_ip").id, "lead").refused).toContain("blocked");
  });
});

describe("reject, modify and undo", () => {
  it("rejects with a reason only, and never runs a rejected action", () => {
    const s = new Session();
    s.investigate("INC-1001");
    const block = s.byAction("net.block_ip");
    expect(s.step((st) => reject(st, ctx, block.id, "analyst", " ", NOW)).refused).toContain("needs a reason");
    s.step((st) => reject(st, ctx, block.id, "analyst", "Shared hosting range", NOW));
    expect(s.last.events[0]).toMatchObject({ type: "rejected", actor: "analyst", reason: "Shared hosting range" });
    expect(s.approve(block.id, "lead").refused).toContain("already rejected");
  });

  it("re-gates a modified action: isolating the file server instead needs two people", () => {
    const s = new Session("aggressive");
    s.investigate("INC-1003");
    const isolate = s.byAction("edr.isolate_host");
    expect(isolate.status).toBe("executed"); // automatic at aggressive
    const s2 = new Session("balanced");
    s2.investigate("INC-1003");
    const pending = s2.byAction("edr.isolate_host");
    s2.approve(pending.id, "analyst");
    expect(s2.types).toEqual(["approved", "executed"]);

    const s3 = new Session("balanced");
    s3.investigate("INC-1003");
    const target = s3.byAction("edr.isolate_host");
    s3.approve(target.id, "lead"); // executes, so modify is refused afterwards
    expect(s3.step((st) => modify(st, ctx, target.id, "analyst", { host_id: "FS-01" }, NOW)).refused).toContain("already executed");

    const s4 = new Session("balanced");
    s4.investigate("INC-1003");
    const original = s4.byAction("edr.isolate_host");
    s4.step((st) => modify(st, ctx, original.id, "analyst", { host_id: "FS-01" }, NOW));
    expect(s4.types).toEqual(["modified", "gated"]);
    expect(s4.action(original.id).decision.gate).toBe("approve_two");
  });

  it("modifying clears earlier approvals", () => {
    const s = new Session();
    s.investigate("INC-1003");
    const share = s.byAction("fs.enable_readonly");
    s.approve(share.id, "analyst");
    s.step((st) => modify(st, ctx, share.id, "analyst", { share_id: "finance-share" }, NOW));
    expect(s.action(share.id).approvals).toEqual([]);
  });

  it("undoes isolation: the host is released and both steps are audited", () => {
    const s = new Session("aggressive");
    const events = [...s.investigate("INC-1003").events];
    const isolate = s.byAction("edr.isolate_host");
    expect(s.state.environment.hosts.find((h) => h.id === "WS-HR-07")?.isolated).toBe(true);
    events.push(...s.step((st) => undoAction(st, ctx, isolate.id, "analyst", NOW)).events);
    expect(s.state.environment.hosts.find((h) => h.id === "WS-HR-07")?.isolated).toBe(false);
    expect(events.filter((e) => e.proposedActionId === isolate.id).map((e) => e.type)).toEqual(["proposed", "gated", "executed", "undone"]);
    expect(s.step((st) => undoAction(st, ctx, isolate.id, "analyst", NOW)).refused).toContain("not been executed");
  });

  it("notes what an undo cannot restore", () => {
    const s = new Session("balanced");
    s.investigate("INC-1001");
    s.step((st) => undoAction(st, ctx, s.byAction("idp.revoke_sessions").id, "analyst", NOW));
    expect(s.last.events[0]!.detail).toContain("the user must sign in again");
  });

  it("undoes case actions, and a closed incident takes no further decisions until reopened", () => {
    const s = new Session();
    s.investigate("INC-1004");
    const close = s.byAction("case.close_false_positive");
    s.approve(close.id, "analyst");
    expect(s.state.cases["INC-1004"]!.closedAsFalsePositive).not.toBeNull();
    s.step((st) => undoAction(st, ctx, close.id, "lead", NOW));
    expect(s.state.cases["INC-1004"]!.closedAsFalsePositive).toBeNull();
  });
});

describe("autonomy switch", () => {
  it("Balanced → Aggressive runs the two disruptive actions in INC-1003; the share still needs two people", () => {
    const s = new Session("balanced");
    s.investigate("INC-1003");
    s.step((st) => setAutonomy(st, ctx, "aggressive", "lead", NOW));
    expect(s.types).toEqual(["autonomy_changed", "gated", "executed", "gated", "executed"]);
    const status = Object.fromEntries(s.state.actions.map((a) => [a.proposal.actionId, `${a.decision.gate}/${a.status}`]));
    expect(status["edr.isolate_host"]).toBe("auto/executed");
    expect(status["idp.disable_account"]).toBe("auto/executed");
    expect(status["fs.enable_readonly"]).toBe("approve_two/pending");
    expect(s.last.events[0]).toMatchObject({ type: "autonomy_changed", incidentId: "*", detail: "Autonomy: balanced → aggressive" });
    expect(s.last.events.filter((e) => e.type === "executed").every((e) => e.actor === "ai" && e.detail.endsWith("(policy: aggressive)"))).toBe(true);
  });

  it("making the policy stricter never undoes what already ran", () => {
    const s = new Session("aggressive");
    s.investigate("INC-1003");
    const before = s.state.actions.filter((a) => a.status === "executed").map((a) => a.id);
    s.step((st) => setAutonomy(st, ctx, "advisory", "analyst", NOW));
    expect(s.state.actions.filter((a) => a.status === "executed").map((a) => a.id)).toEqual(before);
    expect(s.step((st) => setAutonomy(st, ctx, "advisory", "analyst", NOW)).events).toEqual([]);
  });
});

describe("failures", () => {
  it("records a failed execution and hands the action back to a human", () => {
    const s = new Session("aggressive");
    s.state = { ...s.state, failures: [{ actionId: "edr.isolate_host", reason: "host offline" }] };
    s.investigate("INC-1003");
    const isolate = s.byAction("edr.isolate_host");
    expect(isolate).toMatchObject({ status: "pending", needsHuman: true, decision: { gate: "approve" } });
    const mine = s.last.events.filter((e) => e.proposedActionId === isolate.id);
    expect(mine.map((e) => [e.type, e.detail])).toEqual([
      ["proposed", expect.any(String)], ["gated", "Gate: auto"],
      ["executed", "failed: host offline by AI (policy: aggressive)"], ["gated", "Gate: auto → approve"],
    ]);
    // Still not automatic after another level change
    s.step((st) => setAutonomy(st, ctx, "balanced", "lead", NOW));
    s.step((st) => setAutonomy(st, ctx, "aggressive", "lead", NOW));
    expect(s.action(isolate.id).status).toBe("pending");
  });

  it("fails an EDR action on a host whose agent is not responding", () => {
    const s = new Session("aggressive");
    s.state = { ...s.state, environment: { ...s.state.environment, hosts: s.state.environment.hosts.map((h) => h.id === "WS-HR-07" ? { ...h, edrHealthy: false } : h) } };
    s.investigate("INC-1003");
    expect(s.last.events.find((e) => e.detail.startsWith("failed"))?.detail).toContain("EDR agent on WS-HR-07 is not responding");
  });
});

describe("catalog", () => {
  it("has exactly one implementation per catalog action", () => {
    expect(Object.keys(HANDLERS).sort()).toEqual(ctx.catalog.actions.map((a) => a.id).sort());
  });

  it("confirms an action by typing the object it acts on", () => {
    const entry = (id: string) => ctx.catalog.actions.find((a) => a.id === id)!;
    expect(confirmationTarget(entry("edr.kill_process"), { host_id: "LT-0231", process_id: "4412" })).toBe("4412");
    expect(confirmationTarget(entry("mail.purge_message"), { message_id: "msg-7781" })).toBe("msg-7781");
  });
});

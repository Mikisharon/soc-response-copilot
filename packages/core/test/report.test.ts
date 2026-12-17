import { describe, expect, it } from "vitest";
import {
  approve, closeIncident, createSession, investigate, loadConfig, parseRecording, reject, undoAction, type AuditEvent,
  type ExecutorContext, type Outcome, type SessionState,
} from "../src";
import { incidentIds, loadEnvironment, loadIncident, readRepoFile } from "./helpers";

const ctx: ExecutorContext = {
  ...loadConfig(readRepoFile),
  incidents: Object.fromEntries(incidentIds.map((id) => [id, loadIncident(id)])),
};
const recording = (id: string) => parseRecording(readRepoFile(`recordings/${id}/recording.json`));
const at = (minute: number) => `2026-12-01T09:${String(minute).padStart(2, "0")}:00Z`;

/** Keeps the whole audit log, as D1 does. */
class Log {
  state: SessionState = createSession("s-1", loadEnvironment(), ctx);
  events: AuditEvent[] = [];
  apply(outcome: Outcome): Outcome {
    expect(outcome.refused).toBeUndefined();
    this.state = outcome.state;
    this.events.push(...outcome.events);
    return outcome;
  }
  id(actionId: string) { return this.state.actions.find((a) => a.proposal.actionId === actionId)!.id; }
  close(id: string, minute = 30) {
    return closeIncident(this.state, ctx, id, "analyst", recording(id).reporterTemplate, this.events, at(minute));
  }
}

describe("closing an incident and writing the report", () => {
  it("fills every placeholder from the audit log: what ran, who approved, what was rejected or undone", () => {
    const log = new Log();
    log.apply(investigate(log.state, ctx, "INC-1001", recording("INC-1001").planner.data!, at(1)));
    log.apply(undoAction(log.state, ctx, log.id("mail.remove_inbox_rule"), "lead", at(3)));
    log.apply(reject(log.state, ctx, log.id("net.block_ip"), "analyst", "Shared VPN exit node", at(4)));
    const outcome = log.apply(log.close("INC-1001"));

    expect(outcome.events).toHaveLength(1);
    expect(outcome.events[0]).toMatchObject({ type: "closed", actor: "analyst", incidentId: "INC-1001" });
    const report = log.state.cases["INC-1001"]!.report!;
    expect(report.markdown).not.toContain("{{");
    expect(report.values.actions_taken).toContain("**Sign the user out everywhere** (noa.cohen): Sessions of noa.cohen: 2 active → 0. Ran automatically under the policy, 09:01:00 UTC.");
    expect(report.values.actions_taken).toContain("Undone by the SOC lead at 09:03:00 UTC.");
    expect(report.values.rejected_actions).toContain("rejected by the analyst. Reason: Shared VPN exit node");
    expect(report.values.autonomy_level).toBe("balanced");
    // three automatic containment actions (one later undone), no human approvals: agent time only
    expect(report.values.time_to_contain).toMatch(/^6 s, simulated: 6\.2 s of agent work plus 0 human approvals/);
  });

  it("counts human approvals in the simulated time to contain and lists what was left pending", () => {
    const log = new Log();
    log.apply(investigate(log.state, ctx, "INC-1003", recording("INC-1003").planner.data!, at(1)));
    log.apply(approve(log.state, ctx, log.id("edr.isolate_host"), "analyst", null, at(2)));
    const { values } = log.apply(log.close("INC-1003")).state.cases["INC-1003"]!.report!;
    expect(values.actions_taken).toContain("Approved by the analyst, 09:02:00 UTC.");
    expect(values.time_to_contain).toMatch(/^2 min 6 s, .* plus 1 human approval at/);
    expect(values.rejected_actions).toContain("still waiting for a decision when the incident was closed");
  });

  it("says plainly when nothing was contained", () => {
    const log = new Log();
    log.state = { ...log.state, level: "advisory" };
    log.apply(investigate(log.state, ctx, "INC-1004", recording("INC-1004").planner.data!, at(1)));
    const { values } = log.apply(log.close("INC-1004")).state.cases["INC-1004"]!.report!;
    expect(values.time_to_contain).toBe("No containment action ran");
  });

  it("is final: no second close, no further decisions or undo", () => {
    const log = new Log();
    expect(log.close("INC-1001").refused).toContain("Investigate INC-1001 before closing it");
    log.apply(investigate(log.state, ctx, "INC-1001", recording("INC-1001").planner.data!, at(1)));
    log.apply(log.close("INC-1001"));
    expect(log.close("INC-1001").refused).toContain("already closed");
    expect(approve(log.state, ctx, log.id("net.block_ip"), "analyst", null, at(40)).refused).toContain("is closed");
    expect(undoAction(log.state, ctx, log.id("idp.revoke_sessions"), "analyst", at(40)).refused).toContain("report is final");
  });
});

// Reporter, code part (docs/agents/reporter.md): fills the recorded template's placeholders from what actually happened
// in the session. The AI narrative is recorded in advance; only the audit log knows what ran, who approved and what was
// rejected. Pure and deterministic.
import type { Catalog } from "./config";
import type { AuditEvent } from "./contracts";
import type { ActionRecord } from "./executor";
import type { AutonomyLevel } from "./policy";
import { HUMAN_APPROVAL_MS, SIMULATED_AGENT_MS } from "./recording";
import { REPORT_PLACEHOLDERS } from "./guardrails";

export type ReportValues = Record<(typeof REPORT_PLACEHOLDERS)[number], string>;

export interface ReportInputs {
  /** The incident's actions, in proposal order. */
  actions: ActionRecord[];
  /** The incident's audit events up to the close, oldest first. */
  events: AuditEvent[];
  level: AutonomyLevel;
  catalog: Catalog;
}

const AGENT_MS = Object.values(SIMULATED_AGENT_MS).reduce((a, b) => a + b, 0);
const ROLE_NAMES = { analyst: "the analyst", lead: "the SOC lead" } as const;

const lastOf = <T>(items: T[], test: (item: T) => boolean): T | undefined => [...items].reverse().find(test);
const clock = (iso: string) => `${iso.slice(11, 19)} UTC`;
const roleName = (actor: AuditEvent["actor"]) => (actor === "analyst" || actor === "lead" ? ROLE_NAMES[actor] : actor);

function label(catalog: Catalog, record: ActionRecord): string {
  const entry = catalog.actions.find((a) => a.id === record.proposal.actionId);
  const target = Object.values(record.proposal.params).filter((v) => v.length <= 60).join(", ");
  return `**${entry?.label ?? record.proposal.actionId}**${target ? ` (${target})` : ""}`;
}

function approvers(record: ActionRecord): string {
  const roles = [...new Set(record.approvals.map((a) => a.role))].map((r) => ROLE_NAMES[r]);
  return roles.join(" and ");
}

const formatDuration = (ms: number): string => {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes === 0 ? `${seconds} s` : `${minutes} min ${seconds} s`;
};

export function fillReportValues({ actions, events, level, catalog }: ReportInputs): ReportValues {
  const executedEvent = (id: string) =>
    events.find((e) => e.type === "executed" && e.proposedActionId === id && !e.detail.startsWith("failed"));
  const ran = actions.filter((a) => (a.status === "executed" || a.status === "undone") && executedEvent(a.id));

  const taken = ran.map((record) => {
    const executed = executedEvent(record.id)!;
    const how = executed.actor === "ai" ? "ran automatically under the policy" : `approved by ${approvers(record)}`;
    const detail = executed.detail.replace(/ by AI \(policy: \w+\)$/, "");
    let line = `- ${label(catalog, record)}: ${detail}. ${how[0]!.toUpperCase()}${how.slice(1)}, ${clock(executed.time)}.`;
    if (record.status === "undone") {
      const undone = events.find((e) => e.type === "undone" && e.proposedActionId === record.id);
      line += undone ? ` Undone by ${roleName(undone.actor)} at ${clock(undone.time)}.` : " Later undone.";
    }
    return line;
  });

  const notDone = actions
    .filter((a) => a.status === "rejected" || a.status === "pending")
    .map((record) => {
      if (record.status === "pending") {
        const failed = lastOf(events, (e) => e.type === "executed" && e.proposedActionId === record.id);
        return failed
          ? `- ${label(catalog, record)}: attempted, ${failed.detail}; not carried out.`
          : `- ${label(catalog, record)}: still waiting for a decision when the incident was closed; not carried out.`;
      }
      const rejected = lastOf(events, (e) => e.type === "rejected" && e.proposedActionId === record.id);
      return `- ${label(catalog, record)}: rejected by ${rejected ? roleName(rejected.actor) : "a human"}.${rejected?.reason ? ` Reason: ${rejected.reason}` : ""}`;
    });

  const containment = ran.filter((a) => catalog.actions.find((c) => c.id === a.proposal.actionId)?.system !== "case");
  const humanApprovals = containment.reduce((n, a) => n + a.approvals.length, 0);
  const timeToContain =
    containment.length === 0
      ? "No containment action ran"
      : `${formatDuration(AGENT_MS + humanApprovals * HUMAN_APPROVAL_MS)}, simulated: ${(AGENT_MS / 1000).toFixed(1)} s of agent work ` +
        `plus ${humanApprovals} human approval${humanApprovals === 1 ? "" : "s"} at an assumed 2 minutes each`;

  return {
    actions_taken: taken.length > 0 ? taken.join("\n") : "No response actions were carried out.",
    rejected_actions:
      notDone.length > 0 ? `**Not carried out**\n\n${notDone.join("\n")}` : "Every proposed action was decided and carried out.",
    time_to_contain: timeToContain,
    autonomy_level: level,
  };
}

/** Replaces each {{placeholder}} with its value. Unknown placeholders are left as they are (the guard rejects them). */
export const fillTemplate = (template: string, values: Record<string, string>): string =>
  template.replace(/\{\{(.*?)\}\}/g, (match, name: string) => values[name] ?? match);

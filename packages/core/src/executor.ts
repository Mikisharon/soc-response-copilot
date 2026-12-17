// Executor (docs/executor.md) and the human decisions around it (docs/approval-policy.md).
// Pure and deterministic: every function takes the session state and returns a new state plus the audit events for
// exactly the changes it made. Callers pass the time; nothing here reads a clock or calls an LLM.
import type { Catalog, CatalogAction, Policy } from "./config";
import type { AuditEvent, Incident, PlannerOutput, PolicyDecision, ProposedAction, Severity } from "./contracts";
import { decide, type AutonomyLevel } from "./policy";
import { fillReportValues, fillTemplate, type ReportValues } from "./report";
import {
  edr, fileserver, firewall, idp, mail, policyTargets, SimError, undo as undoSim, type Environment, type UndoToken,
} from "./sim";

export type Role = "analyst" | "lead";

export interface CaseState {
  /** Set by case.set_severity; until then the recorded triage severity applies. */
  severityOverride: Severity | null;
  notes: { id: string; text: string }[];
  closedAsFalsePositive: string | null; // the reason, once closed
  /** Set when a human closes the incident (closeIncident). After that the case is final: no decisions, no undo. */
  closedAt: string | null;
  /** The reporter template filled from the audit log at close time. */
  report: { values: ReportValues; markdown: string } | null;
}

/** Closed as a false positive (an action, which can be undone) or closed by a human with a report (final). */
export const isCaseClosed = (c: CaseState | undefined): boolean =>
  c === undefined || c.closedAsFalsePositive != null || c.closedAt != null;

type ExecutorUndo =
  | { kind: "environment"; token: UndoToken }
  | { kind: "case"; incidentId: string; before: CaseState };

export interface ActionRecord {
  id: string; // "<incident>.<proposal id>", e.g. "INC-1001.pa-1": proposal IDs repeat across incidents
  incidentId: string;
  proposal: ProposedAction; // params change when a human modifies the action
  status: "pending" | "executed" | "rejected" | "undone";
  decision: PolicyDecision;
  approvals: { role: Role; time: string }[];
  /** After a failed execution a human decides what next, so the action is never automatic again. */
  needsHuman: boolean;
  /** Set when executed; null for irreversible actions. */
  undo: ExecutorUndo | null;
}

export interface SessionState {
  sessionId: string;
  level: AutonomyLevel;
  environment: Environment;
  cases: Record<string, CaseState>;
  actions: ActionRecord[];
  investigated: string[];
  /** Simulated failures, for testing failure handling: executing this action fails with the reason. */
  failures: { actionId: string; reason: string }[];
  nextEventId: number;
}

/** What doesn't change during a session. */
export interface ExecutorContext {
  catalog: Catalog;
  policy: Policy;
  incidents: Record<string, Incident>;
}

export interface Outcome {
  state: SessionState;
  events: AuditEvent[];
  /** Why nothing happened. Set only when the request was refused; state and events are then unchanged. */
  refused?: string;
}

export function createSession(sessionId: string, environment: Environment, ctx: ExecutorContext): SessionState {
  const cases = Object.fromEntries(
    Object.keys(ctx.incidents).map((id): [string, CaseState] => [id, { severityOverride: null, notes: [], closedAsFalsePositive: null, closedAt: null, report: null }]),
  );
  return {
    sessionId, level: ctx.policy.default_level, environment, cases, actions: [], investigated: [], failures: [], nextEventId: 1,
  };
}

// ---------- Session bookkeeping ----------
/** Collects the state and events of one request. */
class Run {
  events: AuditEvent[] = [];
  constructor(public state: SessionState, readonly ctx: ExecutorContext, readonly now: string) {}

  emit(event: Omit<AuditEvent, "id" | "sessionId" | "time">): void {
    const id = `ae-${this.state.nextEventId}`;
    this.state = { ...this.state, nextEventId: this.state.nextEventId + 1 };
    this.events.push({ id, sessionId: this.state.sessionId, time: this.now, ...event });
  }

  update(record: ActionRecord): void {
    this.state = { ...this.state, actions: this.state.actions.map((a) => (a.id === record.id ? record : a)) };
  }

  done(): Outcome {
    return { state: this.state, events: this.events };
  }
}

const refuse = (state: SessionState, reason: string): Outcome => ({ state, events: [], refused: reason });

const catalogEntry = (ctx: ExecutorContext, actionId: string): CatalogAction | undefined =>
  ctx.catalog.actions.find((a) => a.id === actionId);

/** What the approver types to confirm an irreversible action: the object acted on, the action's last parameter. */
export function confirmationTarget(entry: CatalogAction, params: Record<string, string>): string {
  const names = Object.keys(entry.params);
  return params[names[names.length - 1]!] ?? "";
}

const describe = (ctx: ExecutorContext, proposal: ProposedAction): string => {
  const entry = catalogEntry(ctx, proposal.actionId);
  const target = Object.values(proposal.params).join(", ");
  return `${entry?.label ?? proposal.actionId}${target ? `: ${target}` : ""}`;
};

// ---------- Gates ----------
function computeDecision(run: Run, record: ActionRecord): PolicyDecision {
  const { state, ctx } = run;
  const incident = ctx.incidents[record.incidentId]!;
  const decision = decide(
    record.proposal,
    { catalog: ctx.catalog, policy: ctx.policy, ...policyTargets(state.environment), events: incident.events },
    state.level,
  );
  if (!record.needsHuman || decision.gate !== "auto") return decision;
  return {
    ...decision,
    gate: "approve",
    firedRules: [...decision.firedRules, "executor.failed"],
    explanation: "Approval needed: the last automatic attempt failed.",
  };
}

/**
 * Recomputes the gate. A changed gate is a state change, so it is audited. The rest of the decision (rule IDs,
 * explanation, level) is derived data that is refreshed with it, without an event of its own.
 */
function regate(run: Run, record: ActionRecord): ActionRecord {
  const decision = computeDecision(run, record);
  if (decision.gate === record.decision.gate && decision.typedConfirmation === record.decision.typedConfirmation) {
    if (JSON.stringify(decision) !== JSON.stringify(record.decision)) run.update({ ...record, decision });
    return { ...record, decision };
  }
  const updated = { ...record, decision };
  run.update(updated);
  run.emit({
    actor: "system", type: "gated", incidentId: record.incidentId, proposedActionId: record.id,
    detail: `Gate: ${record.decision.gate} → ${decision.gate}${decision.typedConfirmation ? " + typed confirmation" : ""}`,
    reason: decision.explanation,
  });
  return updated;
}

function isSatisfied(record: ActionRecord): boolean {
  const roles = new Set(record.approvals.map((a) => a.role));
  switch (record.decision.gate) {
    case "auto": return true;
    case "approve": return roles.size >= 1;
    case "approve_two": return roles.has("analyst") && roles.has("lead");
    case "blocked": return false;
  }
}

/** Runs the action if, and only if, its gate is satisfied. Never trusts the caller for this. */
function executeIfSatisfied(run: Run, record: ActionRecord, actor: AuditEvent["actor"]): void {
  if (record.status !== "pending" || !isSatisfied(record)) return;
  const { ctx } = run;
  const entry = catalogEntry(ctx, record.proposal.actionId)!;
  const failure = run.state.failures.find((f) => f.actionId === entry.id)?.reason;
  const by = actor === "ai" ? ` by AI (policy: ${run.state.level})` : "";
  try {
    if (failure) throw new SimError(failure);
    const handler = HANDLERS[entry.id];
    if (!handler) throw new SimError(`no executor for ${entry.id}`);
    const applied = handler({ environment: run.state.environment, cases: run.state.cases }, record.proposal.params, record.incidentId);
    run.state = { ...run.state, environment: applied.world.environment, cases: applied.world.cases };
    const executed: ActionRecord = { ...record, status: "executed", undo: applied.undo };
    run.update(executed);
    run.emit({
      actor, type: "executed", incidentId: record.incidentId, proposedActionId: record.id,
      detail: `${applied.detail}${by}`, reason: record.proposal.rationale,
    });
  } catch (error) {
    if (!(error instanceof SimError)) throw error;
    // The action goes back to a human: it needs approval again, and earlier approvals no longer count.
    const failed: ActionRecord = { ...record, approvals: [], needsHuman: true };
    run.update(failed);
    run.emit({
      actor, type: "executed", incidentId: record.incidentId, proposedActionId: record.id,
      detail: `failed: ${error.message}${by}`,
    });
    regate(run, failed);
  }
}

// ---------- Requests ----------
/** Registers the planner's proposals for an incident, gates them and runs the automatic ones. Runs once per incident. */
export function investigate(
  state: SessionState, ctx: ExecutorContext, incidentId: string, planner: PlannerOutput, now: string,
): Outcome {
  if (!ctx.incidents[incidentId]) return refuse(state, `Unknown incident ${incidentId}`);
  if (state.investigated.includes(incidentId)) return { state, events: [] };
  const run = new Run({ ...state, investigated: [...state.investigated, incidentId] }, ctx, now);

  const proposals = [...planner.actions].sort((a, b) => a.priority - b.priority);
  for (const proposal of proposals) {
    const id = `${incidentId}.${proposal.id}`;
    const placeholder: PolicyDecision = {
      proposedActionId: proposal.id, gate: "blocked", typedConfirmation: false, effectiveBlast: "unknown",
      effectiveConfidence: proposal.confidence, firedRules: [], explanation: "", policyVersion: ctx.policy.version, level: state.level,
    };
    const record: ActionRecord = {
      id, incidentId, proposal, status: "pending", decision: placeholder, approvals: [], needsHuman: false, undo: null,
    };
    run.state = { ...run.state, actions: [...run.state.actions, record] };
    run.emit({
      actor: "ai", type: "proposed", incidentId, proposedActionId: id, detail: describe(ctx, proposal), reason: proposal.rationale,
    });
    const decision = computeDecision(run, record);
    const gated = { ...record, decision };
    run.update(gated);
    run.emit({
      actor: "system", type: "gated", incidentId, proposedActionId: id,
      detail: `Gate: ${decision.gate}${decision.typedConfirmation ? " + typed confirmation" : ""}`, reason: decision.explanation,
    });
    executeIfSatisfied(run, gated, "ai");
  }
  return run.done();
}

function pendingRecord(state: SessionState, actionId: string): ActionRecord | string {
  const record = state.actions.find((a) => a.id === actionId);
  if (!record) return `Unknown action ${actionId}`;
  if (record.status !== "pending") return `Action ${actionId} is already ${record.status}`;
  if (isCaseClosed(state.cases[record.incidentId])) return `Incident ${record.incidentId} is closed`;
  return record;
}

export function approve(
  state: SessionState, ctx: ExecutorContext, actionId: string, role: Role, typedConfirmation: string | null, now: string,
): Outcome {
  const found = pendingRecord(state, actionId);
  if (typeof found === "string") return refuse(state, found);
  const run = new Run(state, ctx, now);
  const record = regate(run, found); // the server decides the gate at the moment of approval
  const { gate } = record.decision;
  if (gate === "blocked") return refuse(state, `Action ${actionId} is blocked: ${record.decision.explanation}`);
  if (gate === "auto") {
    executeIfSatisfied(run, record, "ai");
    return run.done();
  }
  if (record.approvals.some((a) => a.role === role)) return refuse(state, `The ${role} has already approved ${actionId}`);
  if (record.decision.typedConfirmation) {
    const expected = confirmationTarget(catalogEntry(ctx, record.proposal.actionId)!, record.proposal.params);
    if ((typedConfirmation ?? "").trim() !== expected) return refuse(state, `Type "${expected}" to confirm`);
  }
  const approved = { ...record, approvals: [...record.approvals, { role, time: now }] };
  run.update(approved);
  const waiting = gate === "approve_two" && !isSatisfied(approved);
  run.emit({
    actor: role, type: "approved", incidentId: record.incidentId, proposedActionId: actionId,
    detail: `${describe(ctx, record.proposal)}${waiting ? ` (1 of 2; waiting for the ${role === "analyst" ? "lead" : "analyst"})` : ""}`,
  });
  executeIfSatisfied(run, approved, role);
  return run.done();
}

export function reject(
  state: SessionState, ctx: ExecutorContext, actionId: string, role: Role, reason: string, now: string,
): Outcome {
  const found = pendingRecord(state, actionId);
  if (typeof found === "string") return refuse(state, found);
  if (reason.trim() === "") return refuse(state, "A rejection needs a reason");
  const run = new Run(state, ctx, now);
  run.update({ ...found, status: "rejected" });
  run.emit({
    actor: role, type: "rejected", incidentId: found.incidentId, proposedActionId: actionId,
    detail: describe(ctx, found.proposal), reason: reason.trim(),
  });
  return run.done();
}

/** Changes the parameters. The modified action goes through the policy gate again before it can run. */
export function modify(
  state: SessionState, ctx: ExecutorContext, actionId: string, role: Role, params: Record<string, string>, now: string,
): Outcome {
  const found = pendingRecord(state, actionId);
  if (typeof found === "string") return refuse(state, found);
  const run = new Run(state, ctx, now);
  const modified: ActionRecord = { ...found, proposal: { ...found.proposal, params }, approvals: [] };
  run.update(modified);
  run.emit({
    actor: role, type: "modified", incidentId: found.incidentId, proposedActionId: actionId,
    detail: `${describe(ctx, found.proposal)} → ${Object.values(params).join(", ")}`,
  });
  // Always re-gated and audited, even if the gate stays the same: earlier approvals were for other parameters.
  const decision = computeDecision(run, modified);
  const gated = { ...modified, decision };
  run.update(gated);
  run.emit({
    actor: "system", type: "gated", incidentId: found.incidentId, proposedActionId: actionId,
    detail: `Gate: ${decision.gate}${decision.typedConfirmation ? " + typed confirmation" : ""}`, reason: decision.explanation,
  });
  executeIfSatisfied(run, gated, "ai");
  return run.done();
}

export function undoAction(state: SessionState, ctx: ExecutorContext, actionId: string, role: Role, now: string): Outcome {
  const record = state.actions.find((a) => a.id === actionId);
  if (!record) return refuse(state, `Unknown action ${actionId}`);
  if (record.status !== "executed") return refuse(state, `Action ${actionId} has not been executed`);
  if (state.cases[record.incidentId]?.closedAt != null) return refuse(state, `Incident ${record.incidentId} is closed and its report is final`);
  const entry = catalogEntry(ctx, record.proposal.actionId)!;
  if (entry.reversibility === "irreversible" || !record.undo) {
    return refuse(state, `${entry.label} cannot be undone`);
  }
  const run = new Run(state, ctx, now);
  let sideEffect: string | null = null;
  if (record.undo.kind === "environment") {
    run.state = { ...run.state, environment: undoSim(run.state.environment, record.undo.token) };
    sideEffect = record.undo.token.sideEffect;
  } else {
    run.state = { ...run.state, cases: { ...run.state.cases, [record.undo.incidentId]: record.undo.before } };
  }
  run.update({ ...record, status: "undone", undo: null });
  run.emit({
    actor: role, type: "undone", incidentId: record.incidentId, proposedActionId: actionId,
    detail: `${entry.undo ?? "Undone"}: ${Object.values(record.proposal.params).join(", ")}${sideEffect ? `. ${sideEffect}` : ""}`,
  });
  return run.done();
}

/** Changes the autonomy level, recomputes the gates of pending actions and runs those that become automatic. */
export function setAutonomy(state: SessionState, ctx: ExecutorContext, level: AutonomyLevel, role: Role, now: string): Outcome {
  if (level === state.level) return { state, events: [] };
  const run = new Run({ ...state, level }, ctx, now);
  run.emit({ actor: role, type: "autonomy_changed", incidentId: ALL_INCIDENTS, detail: `Autonomy: ${state.level} → ${level}` });
  for (const record of state.actions) {
    if (record.status !== "pending" || isCaseClosed(state.cases[record.incidentId])) continue;
    const gated = regate(run, run.state.actions.find((a) => a.id === record.id)!);
    executeIfSatisfied(run, gated, "ai");
  }
  return run.done();
}

/**
 * A human closes the incident (PRD §9.7). The recorded report template is filled from the incident's audit log so far
 * (docs/agents/reporter.md) and stored with the case. After this the case is final: no more decisions or undo.
 */
export function closeIncident(
  state: SessionState, ctx: ExecutorContext, incidentId: string, role: Role, template: string, priorEvents: AuditEvent[],
  now: string,
): Outcome {
  const current = state.cases[incidentId];
  if (!ctx.incidents[incidentId] || !current) return refuse(state, `Unknown incident ${incidentId}`);
  if (!state.investigated.includes(incidentId)) return refuse(state, `Investigate ${incidentId} before closing it`);
  if (current.closedAt != null) return refuse(state, `Incident ${incidentId} is already closed`);
  const actions = state.actions.filter((a) => a.incidentId === incidentId);
  const events = priorEvents.filter((e) => e.incidentId === incidentId || e.incidentId === ALL_INCIDENTS);
  const values = fillReportValues({ actions, events, level: state.level, catalog: ctx.catalog });
  const run = new Run(state, ctx, now);
  run.state = {
    ...run.state,
    cases: { ...run.state.cases, [incidentId]: { ...current, closedAt: now, report: { values, markdown: fillTemplate(template, values) } } },
  };
  const pending = actions.filter((a) => a.status === "pending").length;
  run.emit({
    actor: role, type: "closed", incidentId,
    detail: `${incidentId} closed; report written${pending ? ` (${pending} pending action${pending === 1 ? "" : "s"} not carried out)` : ""}`,
  });
  return run.done();
}

/** AuditEvent.incidentId is required, so session-wide events use this marker. */
export const ALL_INCIDENTS = "*";

// ---------- Action implementations ----------
interface World {
  environment: Environment;
  cases: Record<string, CaseState>;
}
interface Applied {
  world: World;
  undo: ExecutorUndo | null;
  detail: string;
}
type Handler = (world: World, params: Record<string, string>, incidentId: string) => Applied;

const onEnvironment = (world: World, result: { state: Environment; undo: UndoToken | null }, detail: string): Applied => ({
  world: { ...world, environment: result.state },
  undo: result.undo && { kind: "environment", token: result.undo },
  detail,
});

const onCase = (world: World, incidentId: string, change: (c: CaseState) => CaseState, detail: string): Applied => {
  const before = world.cases[incidentId];
  if (!before) throw new SimError(`No case for ${incidentId}`);
  return {
    world: { ...world, cases: { ...world.cases, [incidentId]: change(before) } },
    undo: { kind: "case", incidentId, before },
    detail,
  };
};

function requireHealthyEdr(env: Environment, hostId: string): void {
  const host = edr.getHost(env, hostId);
  if (host && !host.edrHealthy) throw new SimError(`the EDR agent on ${hostId} is not responding`);
}

/** One implementation per catalog action, checked against config/actions.yaml by the tests. */
export const HANDLERS: Record<string, Handler> = {
  "case.add_note": (w, { text }, incidentId) =>
    onCase(w, incidentId, (c) => ({ ...c, notes: [...c.notes, { id: `note-${c.notes.length + 1}`, text: text! }] }), `Note added to ${incidentId}`),
  "case.set_severity": (w, { severity }, incidentId) =>
    onCase(w, incidentId, (c) => ({ ...c, severityOverride: severity as Severity }), `Severity of ${incidentId} set to ${severity}`),
  "case.close_false_positive": (w, { reason }, incidentId) =>
    onCase(w, incidentId, (c) => ({ ...c, closedAsFalsePositive: reason! }), `${incidentId}: open → closed as false positive`),
  "idp.revoke_sessions": (w, { user_id }) => {
    const active = idp.getActiveSessions(w.environment, user_id!).length;
    return onEnvironment(w, idp.revokeSessions(w.environment, user_id!), `Sessions of ${user_id}: ${active} active → 0`);
  },
  "idp.reset_credentials": (w, { user_id }) =>
    onEnvironment(w, idp.resetCredentials(w.environment, user_id!), `Credentials of ${user_id}: valid → reset required, MFA devices removed`),
  "idp.disable_account": (w, { user_id }) =>
    onEnvironment(w, idp.disableAccount(w.environment, user_id!), `Account ${user_id}: enabled → disabled`),
  "mail.remove_inbox_rule": (w, { user_id, rule_id }) =>
    onEnvironment(w, mail.removeRule(w.environment, user_id!, rule_id!), `Mailbox rule ${rule_id} of ${user_id}: active → removed`),
  "mail.block_sender_domain": (w, { domain }) =>
    onEnvironment(w, mail.blockDomain(w.environment, domain!), `Sender domain ${domain!.toLowerCase()}: allowed → blocked`),
  "mail.purge_message": (w, { message_id }) => {
    const recipients = mail.getMessage(w.environment, message_id!)?.recipients.length ?? 0;
    return onEnvironment(w, mail.purgeMessage(w.environment, message_id!), `Message ${message_id}: in ${recipients} mailboxes → deleted`);
  },
  "edr.isolate_host": (w, { host_id }) => {
    requireHealthyEdr(w.environment, host_id!);
    return onEnvironment(w, edr.isolateHost(w.environment, host_id!), `Host ${host_id}: connected → isolated`);
  },
  "edr.kill_process": (w, { host_id, process_id }) => {
    requireHealthyEdr(w.environment, host_id!);
    const name = edr.getProcesses(w.environment, host_id!).find((p) => p.id === process_id)?.name;
    return onEnvironment(
      w, edr.killProcess(w.environment, host_id!, process_id!),
      `Process ${process_id}${name ? ` (${name})` : ""} on ${host_id}: running → terminated, file quarantined`,
    );
  },
  "fs.enable_readonly": (w, { share_id }) =>
    onEnvironment(w, fileserver.setReadOnly(w.environment, share_id!), `Share ${share_id}: read-write → read-only`),
  "net.block_ip": (w, { ip }) =>
    onEnvironment(w, firewall.blockIp(w.environment, ip!), `IP ${ip}: allowed → blocked at the firewall`),
};

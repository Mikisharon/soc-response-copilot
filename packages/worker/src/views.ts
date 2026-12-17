// What the web app receives: session state shaped for display. Undo tokens and other internals stay on the server.
import { confirmationTarget, enrich, type ActionRecord, type SessionState, type Severity } from "@soc/core";
import { data } from "./bundle";

export function actionView(record: ActionRecord) {
  const entry = data().ctx.catalog.actions.find((a) => a.id === record.proposal.actionId);
  return {
    id: record.id,
    incidentId: record.incidentId,
    actionId: record.proposal.actionId,
    label: entry?.label ?? record.proposal.actionId,
    params: record.proposal.params,
    rationale: record.proposal.rationale,
    evidence: record.proposal.evidence,
    confidence: record.proposal.confidence,
    priority: record.proposal.priority,
    blastRadius: entry?.blast_radius ?? null,
    reversibility: entry?.reversibility ?? null,
    status: record.status,
    decision: record.decision,
    approvals: record.approvals,
    needsHuman: record.needsHuman,
    /** What the approver must type, when the gate requires it. */
    confirmationTarget: entry && record.decision.typedConfirmation ? confirmationTarget(entry, record.proposal.params) : null,
    canUndo: record.status === "executed" && record.undo !== null,
  };
}

export function caseSeverity(state: SessionState, incidentId: string): Severity | null {
  const triage = data().recordings[incidentId]?.triage.data;
  if (!triage) return null;
  if (!state.investigated.includes(incidentId)) return triage.ruleSeverity;
  return state.cases[incidentId]?.severityOverride ?? triage.severity;
}

export function incidentSummary(state: SessionState, incidentId: string) {
  const incident = data().ctx.incidents[incidentId]!;
  const actions = state.actions.filter((a) => a.incidentId === incidentId);
  return {
    id: incident.id,
    title: incident.title,
    createdAt: incident.createdAt,
    startHere: incident.startHere ?? false,
    severity: caseSeverity(state, incidentId),
    investigated: state.investigated.includes(incidentId),
    closed: state.cases[incidentId]?.closedAsFalsePositive != null,
    awaitingApproval: actions.filter((a) => a.status === "pending" && a.decision.gate.startsWith("approve")).length,
  };
}

export function incidentView(state: SessionState, incidentId: string) {
  const { ctx, recordings } = data();
  const incident = ctx.incidents[incidentId]!;
  const recording = recordings[incidentId]!;
  const investigated = state.investigated.includes(incidentId);
  return {
    ...incidentSummary(state, incidentId),
    alerts: incident.alerts,
    events: incident.events,
    case: state.cases[incidentId],
    // Facts from the session's own systems, so they show the effect of executed actions.
    entities: enrich(incident, state.environment).data,
    analysis: investigated
      ? { triage: recording.triage, investigator: recording.investigator, planner: recording.planner }
      : null,
    actions: state.actions.filter((a) => a.incidentId === incidentId).map(actionView),
  };
}

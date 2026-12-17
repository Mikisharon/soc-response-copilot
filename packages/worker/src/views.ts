// What the web app receives: session state shaped for display. Undo tokens and other internals stay on the server.
import {
  confirmationTarget, enrich, isCaseClosed, type ActionRecord, type EnrichmentOutput, type Environment, type Incident,
  type SessionState, type Severity,
} from "@soc/core";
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
    closed: isCaseClosed(state.cases[incidentId]),
    closedAsFalsePositive: state.cases[incidentId]?.closedAsFalsePositive != null,
    reportReady: state.cases[incidentId]?.report != null,
    awaitingApproval: actions.filter((a) => a.status === "pending" && a.decision.gate.startsWith("approve")).length,
  };
}

export function incidentView(state: SessionState, incidentId: string) {
  const { ctx, recordings } = data();
  const incident = ctx.incidents[incidentId]!;
  const recording = recordings[incidentId]!;
  const investigated = state.investigated.includes(incidentId);
  const entities = enrich(incident, state.environment).data;
  return {
    ...incidentSummary(state, incidentId),
    alerts: incident.alerts,
    events: incident.events,
    case: state.cases[incidentId],
    // Facts from the session's own systems, so they show the effect of executed actions.
    entities,
    systemState: entities && systemState(incident, state.environment, entities),
    reportTemplate: state.cases[incidentId]?.report ? recording.reporterTemplate : null,
    analysis: investigated
      ? { triage: recording.triage, investigator: recording.investigator, planner: recording.planner }
      : null,
    actions: state.actions.filter((a) => a.incidentId === incidentId).map(actionView),
  };
}

/**
 * The containment-relevant state of the incident's entities in this session's simulated systems: what the Entities
 * panel shows changing as actions run and are undone.
 */
export function systemState(incident: Incident, env: Environment, entities: EnrichmentOutput) {
  const referenced = (field: string) =>
    [...new Set(incident.events.flatMap((e) => (e.fields[field] === undefined ? [] : [String(e.fields[field])])))];
  return {
    users: entities.users.map((u) => ({
      id: u.id,
      enabled: u.enabled,
      activeSessions: env.sessions.filter((s) => s.userId === u.id && s.active).length,
      credentialsReset: env.pendingResets.includes(u.id),
      mfaDevices: u.mfaDevices.length,
      mailRules: env.mailRules
        .filter((r) => r.userId === u.id)
        .map((r) => ({ id: r.id, forwardTo: r.forwardTo, removed: r.removed })),
    })),
    hosts: entities.hosts.map((h) => ({
      id: h.id,
      isolated: h.isolated,
      processes: env.processes.filter((p) => p.hostId === h.id).map((p) => ({ id: p.id, name: p.name, status: p.status })),
    })),
    ips: entities.ips.map((i) => ({ ip: i.ip, blocked: env.blockedIps.includes(i.ip) })),
    domains: entities.domains.map((d) => ({ domain: d.domain, blocked: env.blockedDomains.includes(d.domain.toLowerCase()) })),
    messages: env.messages
      .filter((m) => referenced("messageId").includes(m.id))
      .map((m) => ({ id: m.id, recipients: m.recipients.length, purged: m.purged })),
    shares: env.shares
      .filter((sh) => referenced("share").includes(sh.id))
      .map((sh) => ({ id: sh.id, hostId: sh.hostId, readOnly: sh.readOnly })),
  };
}

// The shapes the Worker sends (packages/worker/src/views.ts). Contract types come from @soc/core as types only:
// nothing from core runs in the browser, so the app can never compute a gate itself.
import type {
  AgentResult, Alert, AuditEvent, Confidence, EnrichmentOutput, InvestigatorOutput, LogEvent, PlannerOutput, PolicyDecision,
  Severity, TriageOutput,
} from "@soc/core";

export type { AgentResult, AuditEvent, Confidence, InvestigatorOutput, LogEvent, PolicyDecision, Severity };
export type Level = "advisory" | "balanced" | "aggressive";
export type Role = "analyst" | "lead";
export type AgentName = AgentResult<unknown>["agent"];

export interface ActionView {
  id: string;
  incidentId: string;
  actionId: string;
  label: string;
  params: Record<string, string>;
  rationale: string;
  evidence: string[];
  confidence: Confidence;
  priority: number;
  blastRadius: string | null;
  reversibility: "instant" | "recoverable" | "irreversible" | null;
  status: "pending" | "executed" | "rejected" | "undone";
  decision: PolicyDecision;
  approvals: { role: Role; time: string }[];
  needsHuman: boolean;
  confirmationTarget: string | null;
  canUndo: boolean;
}

export interface IncidentSummary {
  id: string;
  title: string;
  createdAt: string;
  startHere: boolean;
  severity: Severity | null;
  investigated: boolean;
  closed: boolean;
  closedAsFalsePositive: boolean;
  reportReady: boolean;
  awaitingApproval: number;
}

export interface SystemState {
  users: { id: string; enabled: boolean; activeSessions: number; credentialsReset: boolean; mfaDevices: number;
    mailRules: { id: string; forwardTo: string | null; removed: boolean }[] }[];
  hosts: { id: string; isolated: boolean; processes: { id: string; name: string; status: "running" | "quarantined" }[] }[];
  ips: { ip: string; blocked: boolean }[];
  domains: { domain: string; blocked: boolean }[];
  messages: { id: string; recipients: number; purged: boolean }[];
  shares: { id: string; hostId: string; readOnly: boolean }[];
}

export interface CaseState {
  severityOverride: Severity | null;
  notes: { id: string; text: string }[];
  closedAsFalsePositive: string | null;
  closedAt?: string | null;
  report?: { values: Record<string, string>; markdown: string } | null;
}

export interface IncidentView extends IncidentSummary {
  alerts: Alert[];
  events: LogEvent[];
  case: CaseState;
  entities: EnrichmentOutput | null;
  systemState: SystemState | null;
  reportTemplate: string | null;
  analysis: {
    triage: AgentResult<TriageOutput>;
    investigator: AgentResult<InvestigatorOutput>;
    planner: AgentResult<PlannerOutput>;
  } | null;
  actions: ActionView[];
}

export interface AutonomyChange {
  level: Level;
  events: AuditEvent[];
  changes: { executedAutomatically: number; needApproval: number; needTwoApprovals: number };
}

export type PlannerOutputView = import("@soc/core").PlannerOutput;

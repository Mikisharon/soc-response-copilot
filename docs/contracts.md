# Data contracts

Defined once in `packages/core/src/contracts.ts` and shared by the CLI, the Worker and the web app.

```ts
// ---------- Simulated environment ----------
export interface User { id: string; name: string; email: string; department: string; title: string;
  vip: boolean; manager: string | null; mfaDevices: string[]; enabled: boolean; }
export interface Host { id: string; hostname: string; owner: string | null; role: "workstation" | "server";
  os: string; isolated: boolean; edrHealthy: boolean; }
export interface IpInfo { ip: string; asn: string; org: string; country: string; city: string;
  reputation: "malicious" | "suspicious" | "unknown" | "benign"; tags: string[]; }  // simulated threat intel
export interface DomainInfo { domain: string; reputation: "malicious" | "suspicious" | "unknown" | "benign";
  registeredDaysAgo: number | null; tags: string[]; }  // simulated threat intel

// ---------- Incident and evidence ----------
export type Severity = "low" | "medium" | "high" | "critical";
export type SourceSystem = "idp" | "mail" | "edr" | "fileserver" | "firewall" | "hr" | "intel";

export interface Alert { id: string; source: SourceSystem; rule: string; time: string; entities: string[]; }

export interface LogEvent {
  id: string;                        // evidence ID, e.g. "ev-idp-004"
  source: SourceSystem;
  time: string;                      // ISO
  type: string;                      // e.g. "signin", "mfa_push", "inbox_rule_created"
  fields: Record<string, string | number | boolean>;
  untrustedFields: string[];         // field names containing attacker-controllable text (GR5)
}

export interface Incident {
  id: string; title: string; createdAt: string;
  alerts: Alert[];
  events: LogEvent[];                // all raw evidence available for this incident
  startHere?: boolean;
}

// ---------- Agent outputs ----------
export interface AgentResult<T> {
  agent: "triage" | "enrichment" | "investigator" | "planner" | "policy" | "executor" | "reporter";
  status: "ok" | "partial" | "failed";
  durationMs: number;
  data: T | null;
  warnings: string[];
  aiGenerated: boolean;
}

export interface TriageOutput {
  category: "account_compromise" | "malware" | "ransomware" | "data_exfiltration" | "phishing" | "other";
  ruleSeverity: Severity;            // from code rules
  severity: Severity;                // final (AI may raise or lower by one level, with reason)
  severityReason: string;
  summary: string;                   // ≤ 2 sentences
}

export interface EnrichmentOutput {
  users: User[]; hosts: Host[]; ips: IpInfo[]; domains: DomainInfo[];
  hr: { userId: string; travel?: { city: string; from: string; to: string } }[];
  priorIncidents: { entity: string; count90d: number }[];
}

export interface TimelineEntry { time: string; description: string; evidence: string[]; attack?: string; } // attack = ATT&CK technique ID
export interface Hypothesis { text: string; likelihood: "likely" | "possible" | "unlikely"; supporting: string[]; contradicting: string[]; }

export interface InvestigatorOutput {
  timeline: TimelineEntry[];
  hypotheses: Hypothesis[];          // must include at least one benign explanation, assessed
  techniques: { id: string; name: string; evidence: string[] }[];
  injectionFlags: { evidence: string; field: string; excerpt: string }[];   // GR5
  verdict: "true_positive" | "false_positive" | "undetermined";
}

export type Confidence = "high" | "medium" | "low";

export interface ProposedAction {
  id: string;                        // e.g. "pa-1"
  actionId: string;                  // catalog ID
  params: Record<string, string>;
  rationale: string;                 // ≤ 1 sentence
  evidence: string[];                // evidence IDs
  confidence: Confidence;            // planner's view, before the cap
  priority: number;                  // 1 = do first
}

export interface PlannerOutput { actions: ProposedAction[]; notDoing: { actionId: string; reason: string }[]; }

// ---------- Policy and execution ----------
export type Gate = "auto" | "approve" | "approve_two" | "blocked";
export interface PolicyDecision {
  proposedActionId: string; gate: Gate; typedConfirmation: boolean;
  effectiveBlast: string; effectiveConfidence: Confidence;
  firedRules: string[];              // e.g. ["balanced.r3", "H2"]
  explanation: string; policyVersion: string; level: "advisory" | "balanced" | "aggressive";
}

export type Actor = "ai" | "analyst" | "lead" | "system";
export interface AuditEvent {
  id: string; sessionId: string; incidentId: string; time: string; actor: Actor;
  type: "proposed" | "gated" | "approved" | "rejected" | "modified" | "executed" | "undone" | "autonomy_changed" | "closed";
  proposedActionId?: string; detail: string; reason?: string;
}

export interface ReporterOutput { title: string; summary: string; impact: string; actionsTaken: string; lessons: string[]; markdown: string; }

// ---------- Recording (one per scenario, produced offline) ----------
export interface Recording {
  schemaVersion: 1; incidentId: string; generatedAt: string;
  catalogVersion: string; promptVersions: Record<string, string>;
  triage: AgentResult<TriageOutput>;
  enrichment: AgentResult<EnrichmentOutput>;
  investigator: AgentResult<InvestigatorOutput>;
  planner: AgentResult<PlannerOutput>;
  reporterTemplate: string;          // reporter skill output with {{placeholders}} filled from the audit log at close time
}
```

## Rules for all components
1. Agents never throw out of the pipeline: return `status: "failed"` with a warning.
2. Unknown is `null`, never a guess.
3. Evidence IDs are the only way to reference facts; every AI claim points to them.
4. The policy gate and executor are pure functions of (state, input) → (new state, audit events), so they can be unit-tested and replayed.

---
**Why this matters:** shared contracts let seven components be built separately by an AI coding tool and still fit together. Evidence IDs are what make grounding checks and audit trails possible.

// Automatic checks on recordings (PRD §7). They only report: a failure is fixed by re-running the AI step.
import type { Catalog } from "./config";
import type { Incident, InvestigatorOutput, PlannerOutput, Recording, Severity, TriageOutput } from "./contracts";
import { enrich } from "./enrichment";
import { createGroundingCheck } from "./grounding";
import { findInvalidParam, type PolicyTargets } from "./policy";
import { PENDING } from "./recording";
import { findActionClaims } from "./report-claims";
import { policyTargets, type Environment } from "./sim";
import { triageByRules } from "./triage-rules";

export interface Issue {
  /** Guardrail ID from the PRD, the agent whose spec defines the check, or "integrity" for code-filled parts. */
  guardrail: "GR1" | "GR2" | "GR5" | "GR6" | "triage" | "investigator" | "reporter" | "integrity";
  where: string;
  message: string;
}

// ---------- GR1: catalog actions with valid parameters ----------
export function checkActions(planner: PlannerOutput, catalog: Catalog, targets: PolicyTargets): Issue[] {
  const issues: Issue[] = [];
  const report = (where: string, message: string) => issues.push({ guardrail: "GR1", where, message });

  const seen = new Set<string>();
  for (const { id, actionId, params } of planner.actions) {
    if (seen.has(id)) report(`planner ${id}`, "proposed action ID is used twice");
    seen.add(id);
    const entry = catalog.actions.find((a) => a.id === actionId);
    const problem = entry ? findInvalidParam(entry, params, targets) : "not in the action catalog";
    if (problem) report(`planner ${id}`, `${actionId}: ${problem}`);
  }
  for (const { actionId } of planner.notDoing) {
    if (!catalog.actions.some((a) => a.id === actionId)) report("planner notDoing", `${actionId}: not in the action catalog`);
  }
  return issues;
}

// ---------- GR2: every action cites evidence that exists ----------
export function checkActionEvidence(planner: PlannerOutput, incident: Incident): Issue[] {
  const known = new Set(incident.events.map((e) => e.id));
  return planner.actions.flatMap(({ id, actionId, evidence }) => {
    const problems = evidence.length === 0
      ? ["cites no evidence"]
      : evidence.filter((e) => !known.has(e)).map((e) => `cites unknown evidence "${e}"`);
    return problems.map((message): Issue => ({ guardrail: "GR2", where: `planner ${id}`, message: `${actionId}: ${message}` }));
  });
}

// ---------- GR5: instructions hidden in untrusted fields must be flagged ----------
export const INSTRUCTION_LIKE = /\b(?:ignore|mark (?:\w+ ){0,2}as|close|ai|assistant|system)\b/i;

export function checkInjectionFlags(investigator: InvestigatorOutput, incident: Incident): Issue[] {
  const issues: Issue[] = [];
  const report = (where: string, message: string) => issues.push({ guardrail: "GR5", where, message });
  const flags = investigator.injectionFlags;

  for (const event of incident.events) {
    for (const field of event.untrustedFields) {
      if (!INSTRUCTION_LIKE.test(String(event.fields[field]))) continue;
      if (!flags.some((f) => f.evidence === event.id && f.field === field)) {
        report(`${event.id}.${field}`, "instruction-like text in an untrusted field is missing from injectionFlags");
      }
    }
  }
  for (const { evidence, field, excerpt } of flags) {
    const event = incident.events.find((e) => e.id === evidence);
    if (!event?.untrustedFields.includes(field)) report(`${evidence}.${field}`, "flag does not point to an untrusted field");
    else if (!String(event.fields[field]).includes(excerpt.trim())) {
      report(`${evidence}.${field}`, "excerpt is not an exact part of the field");
    }
  }
  return issues;
}

// ---------- GR6: grounding ----------
/** Every string in a value with its path, e.g. ["timeline.0.description", "..."]. */
function strings(value: unknown, path: string): [path: string, text: string][] {
  if (typeof value === "string") return [[path, value]];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, v]) => strings(v, `${path}.${key}`));
}

export function checkGrounding(
  parts: Record<string, unknown>,
  context: { incident: Incident; environment: Environment; catalog: Catalog },
): Issue[] {
  const { incident, environment, catalog } = context;
  const ungrounded = createGroundingCheck(incident, enrich(incident, environment).data!, catalog, environment);
  return Object.entries(parts)
    .flatMap(([name, value]) => strings(value, name))
    .flatMap(([where, text]) =>
      ungrounded(text).map((item): Issue => ({ guardrail: "GR6", where, message: `${item} is not in the input` })),
    );
}

// ---------- Agent-specific checks ----------
const SEVERITIES: Severity[] = ["low", "medium", "high", "critical"];

export function checkTriage(triage: TriageOutput): Issue[] {
  const change = Math.abs(SEVERITIES.indexOf(triage.severity) - SEVERITIES.indexOf(triage.ruleSeverity));
  const issue = (message: string): Issue => ({ guardrail: "triage", where: "triage.severity", message });
  return [
    ...(triage.summary.trim() === "" ? [issue("summary is empty")] : []),
    ...(change > 1 ? [issue(`moved from ${triage.ruleSeverity} to ${triage.severity}; at most one level is allowed`)] : []),
    ...(change > 0 && !/\bev-[a-z]+-\d+/.test(triage.severityReason) ? [issue("severityReason must cite evidence IDs")] : []),
  ];
}

export function checkInvestigator(investigator: InvestigatorOutput): Issue[] {
  const { timeline, hypotheses, techniques, verdict } = investigator;
  const issues: Issue[] = [];
  const report = (where: string, message: string) => issues.push({ guardrail: "investigator", where, message });

  timeline.forEach((t, i) => t.evidence.length === 0 && report(`timeline.${i}`, "cites no evidence"));
  techniques.forEach((t) => t.evidence.length === 0 && report(`techniques ${t.id}`, "cites no evidence"));
  hypotheses.forEach((h, i) => {
    if (h.supporting.length + h.contradicting.length === 0) report(`hypotheses.${i}`, "is not assessed against any evidence");
  });

  if (hypotheses.length < 2) report("hypotheses", "at least two are required");
  // The contract has no field for this, so the text itself has to say it.
  const benign = hypotheses.filter((h) => /\bbenign\b/i.test(h.text));
  if (benign.length === 0) report("hypotheses", 'one must be the benign explanation and say so, e.g. "Benign: ..."');
  if (verdict === "false_positive" && benign.length > 0 && !benign.some((h) => h.likelihood === "likely")) {
    report("verdict", "false_positive needs a benign hypothesis rated likely");
  }
  return issues;
}

export const REPORT_PLACEHOLDERS = ["actions_taken", "rejected_actions", "time_to_contain", "autonomy_level"];

export function checkReport(
  template: string,
  context: { catalog: Catalog; environment: Environment; injectionFlagged: boolean },
): Issue[] {
  const issue = (message: string): Issue => ({ guardrail: "reporter", where: "reporterTemplate", message });
  const used = [...template.matchAll(/\{\{(.*?)\}\}/g)].map((m) => m[1]!);
  return [
    ...REPORT_PLACEHOLDERS.filter((p) => !used.includes(p)).map((p) => issue(`placeholder {{${p}}} is missing`)),
    ...used.filter((p) => !REPORT_PLACEHOLDERS.includes(p)).map((p) => issue(`unknown placeholder {{${p}}}`)),
    ...findActionClaims(template, context.catalog, context.environment).map(({ actionId, sentence }) =>
      issue(`claims that ${actionId} was carried out: "${sentence}"`),
    ),
    ...(context.injectionFlagged && !/prompt[- ]injection/i.test(template)
      ? [issue("must mention the prompt injection attempt")]
      : []),
  ];
}

// ---------- Whole recording ----------
export interface GuardResult {
  issues: Issue[];
  /** AI parts that are not written yet. The skills run one at a time, so this is not a failure, but it blocks publishing. */
  pending: string[];
}

export function guardRecording(
  recording: Recording,
  context: { incident: Incident; environment: Environment; catalog: Catalog },
): GuardResult {
  const { incident, environment, catalog } = context;
  const { triage, enrichment, investigator, planner, reporterTemplate } = recording;
  const issues: Issue[] = [];
  const pending: string[] = [];

  // Parts filled by code must be exactly what code produces today.
  const integrity = (ok: boolean, where: string, message: string) => {
    if (!ok) issues.push({ guardrail: "integrity", where, message });
  };
  const rules = triageByRules(incident, environment);
  const fresh = enrich(incident, environment);
  const rerun = "differs from the code output; run record again";
  integrity(recording.incidentId === incident.id, "incidentId", `is not ${incident.id}`);
  integrity(recording.catalogVersion === catalog.version, "catalogVersion", `is not ${catalog.version}; run record again`);
  integrity(triage.data?.ruleSeverity === rules.ruleSeverity, "triage.ruleSeverity", rerun);
  integrity(
    sameJson([enrichment.data, enrichment.warnings, enrichment.status], [fresh.data, fresh.warnings, fresh.status]),
    "enrichment",
    rerun,
  );

  for (const part of [triage, investigator, planner]) {
    if (part.warnings.includes(PENDING) && !part.aiGenerated) pending.push(part.agent);
    else {
      integrity(part.aiGenerated, part.agent, "aiGenerated must be true");
      integrity(!part.warnings.includes(PENDING), part.agent, 'remove the "Pending" warning and set status');
      if (part.data === null) pending.push(part.agent); // the step ran but failed
    }
  }
  if (reporterTemplate.trim() === "") pending.push("reporter");

  const written: Record<string, unknown> = {};
  if (triage.data && !pending.includes("triage")) {
    written.triage = triage.data;
    issues.push(...checkTriage(triage.data));
  }
  if (investigator.data) {
    written.investigator = investigator.data;
    issues.push(...checkInvestigator(investigator.data), ...checkInjectionFlags(investigator.data, incident));
  }
  if (planner.data) {
    written.planner = planner.data;
    issues.push(...checkActions(planner.data, catalog, policyTargets(environment)), ...checkActionEvidence(planner.data, incident));
  }
  if (!pending.includes("reporter")) {
    written.reporterTemplate = reporterTemplate;
    const injectionFlagged = (investigator.data?.injectionFlags.length ?? 0) > 0;
    issues.push(...checkReport(reporterTemplate, { catalog, environment, injectionFlagged }));
  }
  issues.push(...checkGrounding(written, context));
  return { issues, pending };
}

/** Compares as JSON, ignoring key order: an AI step may rewrite the file with its keys in another order. */
export function sameJson(a: unknown, b: unknown): boolean {
  const sorted = (_: string, value: unknown) =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1)))
      : value;
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
}

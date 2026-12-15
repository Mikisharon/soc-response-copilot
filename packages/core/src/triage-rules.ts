// Triage part A (docs/agents/triage.md): the predictable baseline the AI may adjust by one level.
import type { Incident, Severity, TriageOutput } from "./contracts";
import { intel, type Environment } from "./sim";

export interface RuleTriage {
  category: TriageOutput["category"];
  ruleSeverity: Severity;
}

// Checked in order: an incident with several alerts gets the most specific category.
const CATEGORY_BY_ALERT: [string, TriageOutput["category"]][] = [
  ["mass_file_modification", "ransomware"],
  ["beaconing_to_malicious_ip", "malware"],
  ["suspicious_process", "malware"],
  ["mfa_push_fatigue", "account_compromise"],
  ["external_forwarding_rule", "account_compromise"],
  ["impossible_travel", "account_compromise"],
];

export function triageByRules(incident: Incident, environment: Environment): RuleTriage {
  const alertRules = new Set(incident.alerts.map((a) => a.rule));
  const category = CATEGORY_BY_ALERT.find(([rule]) => alertRules.has(rule))?.[1] ?? "other";
  return { category, ruleSeverity: severityByRules(incident, environment, alertRules) };
}

function severityByRules(incident: Incident, environment: Environment, alertRules: Set<string>): Severity {
  const { events } = incident;

  const massModification = events.some(
    ({ source, fields }) =>
      source === "fileserver" && Number(fields.filesModified) > 1000 && Number(fields.windowMinutes) <= 10,
  );
  if (massModification) return "critical";

  const hostsWithProcessAlert = new Set(
    events.filter((e) => e.source === "edr" && e.type === "process_alert").map((e) => e.fields.host),
  );
  const malwareCallingHome = events.some(
    ({ source, type, fields }) =>
      source === "edr" &&
      type === "network_connection" &&
      hostsWithProcessAlert.has(fields.host) &&
      intel.lookupIp(environment, String(fields.ip))?.reputation === "malicious",
  );
  if (malwareCallingHome) return "high";

  const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1).toLowerCase();
  const companyDomains = new Set(environment.users.map((u) => domainOf(u.email)));
  const externalForwarding = events.some(
    ({ type, fields }) =>
      type === "inbox_rule_created" &&
      fields.forwardTo !== undefined &&
      !companyDomains.has(domainOf(String(fields.forwardTo))),
  );
  if (externalForwarding) return "high";

  if (alertRules.size === 1 && alertRules.has("impossible_travel")) return "medium";
  return "low";
}

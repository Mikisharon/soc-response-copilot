// Recordings: what the AI steps read (input.json) and the file they fill in (recording.json).
import { z } from "zod";
import type {
  AgentResult, EnrichmentOutput, Incident, InvestigatorOutput, LogEvent, PlannerOutput, Recording, TriageOutput,
} from "./contracts";
import type { Environment } from "./sim";
import { enrich } from "./enrichment";
import { triageByRules } from "./triage-rules";

/** Marks a part that an AI skill still has to write. */
export const PENDING = "Pending: not written by the AI step yet";

// ---------- Building ----------
/** Wraps attacker-controllable text as data (GR5). The text can't close its own wrapper. */
export function wrapUntrusted(event: LogEvent): LogEvent {
  const fields = { ...event.fields };
  for (const field of event.untrustedFields) {
    const text = String(fields[field]).replace(/<(?=\s*\/?\s*untrusted)/gi, "&lt;");
    fields[field] = `<untrusted field="${field}" evidence="${event.id}">\n${text}\n</untrusted>`;
  }
  return { ...event, fields };
}

export interface RecordingInput {
  incident: Incident; // untrusted fields wrapped
  enrichment: AgentResult<EnrichmentOutput>;
  triage: AgentResult<TriageOutput>;
}

/** Everything the AI steps may know. Never includes the autonomy level or the policy (decision D5). */
export function buildInput(incident: Incident, environment: Environment): RecordingInput {
  const { category, ruleSeverity } = triageByRules(incident, environment);
  return {
    incident: { ...incident, events: incident.events.map(wrapUntrusted) },
    enrichment: enrich(incident, environment),
    triage: {
      ...pending("triage"),
      data: { category, ruleSeverity, severity: ruleSeverity, severityReason: "", summary: "" },
    },
  };
}

export function buildRecording(
  input: RecordingInput,
  meta: Pick<Recording, "generatedAt" | "catalogVersion" | "promptVersions">,
): Recording {
  return {
    schemaVersion: 1,
    incidentId: input.incident.id,
    ...meta,
    triage: input.triage,
    enrichment: input.enrichment,
    investigator: pending("investigator"),
    planner: pending("planner"),
    reporterTemplate: "",
  };
}

const pending = (agent: "triage" | "investigator" | "planner"): AgentResult<never> => ({
  agent, status: "partial", durationMs: 0, data: null, warnings: [PENDING], aiGenerated: false,
});

// ---------- Validating the file shape ----------
const text = z.string().min(1);
const ids = z.array(z.string());
const severity = z.enum(["low", "medium", "high", "critical"]);

const agentResult = <A extends string, T>(agent: A, data: z.ZodType<T>) =>
  z.strictObject({
    agent: z.literal(agent),
    status: z.enum(["ok", "partial", "failed"]),
    durationMs: z.number().nonnegative(),
    data: data.nullable(),
    warnings: z.array(z.string()),
    aiGenerated: z.boolean(),
  });

const triage: z.ZodType<TriageOutput> = z.strictObject({
  category: z.enum(["account_compromise", "malware", "ransomware", "data_exfiltration", "phishing", "other"]),
  ruleSeverity: severity,
  severity,
  severityReason: z.string(), // empty until the triage skill has run
  summary: z.string(),
});

const enrichment: z.ZodType<EnrichmentOutput> = z.strictObject({
  // Compared with a fresh run by the guard, so the records need no detailed schema here.
  users: z.array(z.custom<EnrichmentOutput["users"][number]>()),
  hosts: z.array(z.custom<EnrichmentOutput["hosts"][number]>()),
  ips: z.array(z.custom<EnrichmentOutput["ips"][number]>()),
  domains: z.array(z.custom<EnrichmentOutput["domains"][number]>()),
  hr: z.array(z.custom<EnrichmentOutput["hr"][number]>()),
  priorIncidents: z.array(z.custom<EnrichmentOutput["priorIncidents"][number]>()),
});

const techniqueId = z.string().regex(/^T\d{4}(\.\d{3})?$/, "Not an ATT&CK technique ID");

const investigator: z.ZodType<InvestigatorOutput> = z.strictObject({
  timeline: z
    .array(z.strictObject({ time: z.iso.datetime(), description: text, evidence: ids, attack: techniqueId.optional() }))
    .min(1),
  hypotheses: z.array(
    z.strictObject({
      text, likelihood: z.enum(["likely", "possible", "unlikely"]), supporting: ids, contradicting: ids,
    }),
  ),
  techniques: z.array(z.strictObject({ id: techniqueId, name: text, evidence: ids })),
  injectionFlags: z.array(z.strictObject({ evidence: z.string(), field: z.string(), excerpt: text })),
  verdict: z.enum(["true_positive", "false_positive", "undetermined"]),
});

const planner: z.ZodType<PlannerOutput> = z.strictObject({
  actions: z.array(
    z.strictObject({
      id: text, actionId: text, params: z.record(z.string(), z.string()), rationale: text, evidence: ids,
      confidence: z.enum(["high", "medium", "low"]), priority: z.number().int().positive(),
    }),
  ),
  notDoing: z.array(z.strictObject({ actionId: text, reason: text })),
});

const recordingSchema: z.ZodType<Recording> = z.strictObject({
  schemaVersion: z.literal(1),
  incidentId: text,
  generatedAt: z.iso.datetime(),
  catalogVersion: text,
  promptVersions: z.record(z.string(), z.string()),
  triage: agentResult("triage", triage),
  enrichment: agentResult("enrichment", enrichment),
  investigator: agentResult("investigator", investigator),
  planner: agentResult("planner", planner),
  reporterTemplate: z.string(),
});

export function parseRecording(json: string): Recording {
  const result = recordingSchema.safeParse(JSON.parse(json));
  if (!result.success) throw new Error(`Invalid recording.json:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/**
 * Simulated processing time per agent, within the PRD's 0.5–2 s. The Worker pauses this long when it replays a
 * recording, and the evaluation counts it in the simulated time to contain. (Recorded durations are not real timings.)
 */
export const SIMULATED_AGENT_MS = {
  triage: 900, enrichment: 600, investigator: 2000, planner: 1500, policy: 500, executor: 700,
} as const satisfies Partial<Record<AgentResult<unknown>["agent"], number>>;

/** eval/README.md: the simulated time to contain assumes 2 minutes per human approval. */
export const HUMAN_APPROVAL_MS = 2 * 60 * 1000;

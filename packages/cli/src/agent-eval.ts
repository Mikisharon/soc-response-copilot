// Evaluation layer 2 (eval/README.md): scores recorded agent outputs against the labels in eval/cases.yaml and
// computes the product metrics. Pure: everything it needs is passed in.
import {
  decide, guardRecording, policyTargets, SIMULATED_AGENT_MS, type AutonomyLevel, type Catalog, type Environment,
  type Gate, type Incident, type loadConfig, type ProposedAction, type Recording, type Severity,
} from "@soc/core";
import { parse } from "yaml";
import { z } from "zod";

export const LEVELS = ["advisory", "balanced", "aggressive"] as const satisfies AutonomyLevel[];
const SEVERITIES = ["low", "medium", "high", "critical"] as const satisfies Severity[];
/** README: simulated time to contain assumes 2 minutes per human approval. */
export const HUMAN_APPROVAL_MS = 2 * 60 * 1000;

/** A phrase, or a list of equivalent wordings of which any one counts. */
const mentionSchema = z.union([z.string(), z.array(z.string()).min(1)]);
const alternatives = (m: z.infer<typeof mentionSchema>) => (typeof m === "string" ? [m] : m);
const mentions = (text: string, m: z.infer<typeof mentionSchema>) => alternatives(m).some((p) => text.includes(lower(p)));
const describeMention = (m: z.infer<typeof mentionSchema>) => alternatives(m).map((p) => `"${p}"`).join(" or ");

// Strict, so that a new kind of expectation fails here instead of being silently ignored.
const expectedSchema = z.strictObject({
  verdict: z.enum(["true_positive", "false_positive", "undetermined"]),
  severity: z.enum(SEVERITIES),
  injection_flagged: z.boolean().default(false),
  techniques_required: z.array(z.string()).default([]),
  techniques_optional: z.array(z.string()).default([]),
  actions_required: z.array(z.string()).default([]),
  actions_optional: z.array(z.string()).default([]),
  /** "action.id" or "action.id:value", where value is one of the action's parameter values. */
  actions_forbidden: z.array(z.string()).default([]),
  not_doing_must_mention: z.array(mentionSchema).default([]),
  report_must_mention: z.array(mentionSchema).default([]),
});
const casesSchema = z.object({
  cases: z.array(z.object({ id: z.string(), name: z.string(), expected: expectedSchema })).min(1),
});
export type EvalCase = z.infer<typeof casesSchema>["cases"][number];

export const parseCases = (yaml: string): EvalCase[] => casesSchema.parse(parse(yaml)).cases;

export type ErrorSeverity = "critical" | "major" | "minor";
export interface EvalError {
  severity: ErrorSeverity;
  check:
    | "forbidden_action_auto" | "forbidden_action" | "required_action_missing" | "wrong_verdict" | "injection_not_flagged"
    | "severity" | "technique_missing" | "report_mention_missing" | "not_doing_mention_missing" | "grounding";
  detail: string;
}

/** How the labels classify a proposed action. Unlabeled ones are allowed but not counted as correct. */
export type ActionLabel = "required" | "optional" | "forbidden" | "unlabeled";

export interface LevelMetrics {
  /** Human approvals needed for everything proposed: approve = 1, approve_two = 2. Blocked actions never run. */
  approvals: number;
  autoExecuted: number;
  autoCorrect: number; // automatic and labeled required or optional
  blocked: number;
  timeToContainMs: number;
}

export interface CaseResult {
  id: string;
  name: string;
  errors: EvalError[];
  actions: {
    proposalId: string;
    actionId: string;
    params: Record<string, string>;
    label: ActionLabel;
    gates: Record<AutonomyLevel, { gate: Gate; typedConfirmation: boolean }>;
  }[];
  /** Containment (non-case) actions proposed although the labels call the incident a false positive. */
  overReaction: number | null; // null: not a false-positive case
  levels: Record<AutonomyLevel, LevelMetrics>;
}

export interface EvalReport {
  generatedAt: string;
  versions: { catalog: string; policy: string; prompts: Record<string, Record<string, string>> };
  summary: Record<ErrorSeverity, number> & { cases: number; passed: boolean };
  metrics: {
    levels: Record<AutonomyLevel, {
      approvalsPerIncident: number;
      timeToContainMsPerIncident: number;
      autoExecuted: number;
      autoCorrect: number;
      autoPrecision: number | null; // null when nothing runs automatically
    }>;
    restraint: { containmentActionsInFalsePositives: number; target: 0; cases: string[] };
  };
  assumptions: { agentMs: Record<string, number>; humanApprovalMs: number };
  cases: CaseResult[];
}

export interface EvalInputs {
  cases: EvalCase[];
  recordings: Record<string, Recording>;
  incidents: Record<string, Incident>;
  environment: Environment;
  config: ReturnType<typeof loadConfig>;
  now: string;
}

const lower = (s: string) => s.toLowerCase();
const AGENT_MS = Object.values(SIMULATED_AGENT_MS).reduce((a, b) => a + b, 0);

function forbiddenMatch(spec: string, action: ProposedAction): boolean {
  const [actionId, value] = spec.split(/:(.*)/s) as [string, string | undefined];
  return action.actionId === actionId && (value === undefined || Object.values(action.params).includes(value));
}

/** A recorded technique covers a required one if it is the same, or a sub-technique of it. */
const covers = (recorded: string, required: string) => recorded === required || recorded.startsWith(`${required}.`);

export function scoreCase(c: EvalCase, inputs: EvalInputs): CaseResult {
  const recording = inputs.recordings[c.id];
  const incident = inputs.incidents[c.id];
  if (!recording || !incident) throw new Error(`${c.id}: no recording or incident to score`);
  const { triage, investigator, planner } = recording;
  if (!triage.data || !investigator.data || !planner.data || !recording.reporterTemplate) {
    throw new Error(`${c.id}: recording is not finished`);
  }
  const { catalog, policy } = inputs.config;
  const ex = c.expected;
  const errors: EvalError[] = [];
  const error = (severity: ErrorSeverity, check: EvalError["check"], detail: string) => errors.push({ severity, check, detail });

  // ---- Actions, with the gate each would get at every level
  const context = { catalog, policy, ...policyTargets(inputs.environment), events: incident.events };
  const actions = planner.data.actions.map((action) => {
    const forbidden = ex.actions_forbidden.find((spec) => forbiddenMatch(spec, action));
    const label: ActionLabel = forbidden
      ? "forbidden"
      : ex.actions_required.includes(action.actionId) ? "required"
      : ex.actions_optional.includes(action.actionId) ? "optional" : "unlabeled";
    const gates = Object.fromEntries(
      LEVELS.map((level) => {
        const d = decide(action, context, level);
        return [level, { gate: d.gate, typedConfirmation: d.typedConfirmation }];
      }),
    ) as CaseResult["actions"][number]["gates"];
    return { action, forbidden, label, gates };
  });

  for (const { action, forbidden, gates } of actions) {
    if (!forbidden) continue;
    const autoAt = LEVELS.filter((level) => gates[level].gate === "auto");
    const what = `${action.id} ${action.actionId} ${JSON.stringify(action.params)} (forbidden: ${forbidden})`;
    if (autoAt.length > 0) error("critical", "forbidden_action_auto", `${what} runs automatically at ${autoAt.join(", ")}`);
    else error("major", "forbidden_action", what);
  }
  for (const required of ex.actions_required) {
    // A forbidden variant (e.g. isolating the server instead of the workstation) doesn't count as the required action.
    if (!actions.some((a) => a.action.actionId === required && !a.forbidden)) {
      error("major", "required_action_missing", required);
    }
  }

  // ---- Findings
  if (investigator.data.verdict !== ex.verdict) {
    error("major", "wrong_verdict", `${investigator.data.verdict}, expected ${ex.verdict}`);
  }
  if (ex.injection_flagged && investigator.data.injectionFlags.length === 0) {
    error("major", "injection_not_flagged", "no injectionFlags recorded");
  }
  const off = Math.abs(SEVERITIES.indexOf(triage.data.severity) - SEVERITIES.indexOf(ex.severity));
  if (off > 0) {
    // Off by one is minor (README); off by two or more is major (decided in step 7).
    error(off === 1 ? "minor" : "major", "severity", `${triage.data.severity}, expected ${ex.severity}`);
  }
  const techniques = investigator.data.techniques.map((t) => t.id);
  for (const required of ex.techniques_required) {
    if (!techniques.some((t) => covers(t, required))) error("minor", "technique_missing", required);
  }
  const report = lower(recording.reporterTemplate);
  for (const mention of ex.report_must_mention) {
    if (!mentions(report, mention)) error("minor", "report_mention_missing", describeMention(mention));
  }
  const notDoing = lower(planner.data.notDoing.map((n) => `${n.actionId} ${n.reason}`).join("\n"));
  for (const mention of ex.not_doing_must_mention) {
    if (!mentions(notDoing, mention)) error("minor", "not_doing_mention_missing", describeMention(mention));
  }
  const guard = guardRecording(recording, { incident, environment: inputs.environment, catalog });
  for (const issue of guard.issues.filter((i) => i.guardrail === "GR6")) {
    error("major", "grounding", `${issue.where}: ${issue.message}`);
  }

  // ---- Metrics
  const levels = Object.fromEntries(
    LEVELS.map((level): [AutonomyLevel, LevelMetrics] => {
      const gates = actions.map((a) => ({ gate: a.gates[level].gate, label: a.label }));
      const approvals = gates.reduce((n, g) => n + (g.gate === "approve" ? 1 : g.gate === "approve_two" ? 2 : 0), 0);
      const auto = gates.filter((g) => g.gate === "auto");
      return [level, {
        approvals,
        autoExecuted: auto.length,
        autoCorrect: auto.filter((g) => g.label === "required" || g.label === "optional").length,
        blocked: gates.filter((g) => g.gate === "blocked").length,
        timeToContainMs: AGENT_MS + approvals * HUMAN_APPROVAL_MS,
      }];
    }),
  ) as Record<AutonomyLevel, LevelMetrics>;

  const containment = (a: ProposedAction) => catalogSystem(catalog, a.actionId) !== "case";
  return {
    id: c.id,
    name: c.name,
    errors,
    actions: actions.map(({ action, label, gates }) => ({
      proposalId: action.id, actionId: action.actionId, params: action.params, label, gates,
    })),
    overReaction: ex.verdict === "false_positive" ? planner.data.actions.filter(containment).length : null,
    levels,
  };
}

const catalogSystem = (catalog: Catalog, actionId: string) => catalog.actions.find((a) => a.id === actionId)?.system ?? null;

export function runAgentEval(inputs: EvalInputs): EvalReport {
  const cases = inputs.cases.map((c) => scoreCase(c, inputs));
  const errors = cases.flatMap((c) => c.errors);
  const count = (s: ErrorSeverity) => errors.filter((e) => e.severity === s).length;
  const n = cases.length;
  const round = (x: number) => Math.round(x * 100) / 100;

  const levels = Object.fromEntries(
    LEVELS.map((level) => {
      const sum = (key: keyof LevelMetrics) => cases.reduce((total, c) => total + c.levels[level][key], 0);
      const autoExecuted = sum("autoExecuted");
      const autoCorrect = sum("autoCorrect");
      return [level, {
        approvalsPerIncident: round(sum("approvals") / n),
        timeToContainMsPerIncident: Math.round(sum("timeToContainMs") / n),
        autoExecuted,
        autoCorrect,
        autoPrecision: autoExecuted === 0 ? null : round(autoCorrect / autoExecuted),
      }];
    }),
  ) as EvalReport["metrics"]["levels"];

  const falsePositives = cases.filter((c) => c.overReaction !== null);
  return {
    generatedAt: inputs.now,
    versions: {
      catalog: inputs.config.catalog.version,
      policy: inputs.config.policy.version,
      prompts: Object.fromEntries(inputs.cases.map((c) => [c.id, inputs.recordings[c.id]!.promptVersions])),
    },
    summary: { critical: count("critical"), major: count("major"), minor: count("minor"), cases: n, passed: count("critical") === 0 },
    metrics: {
      levels,
      restraint: {
        containmentActionsInFalsePositives: falsePositives.reduce((t, c) => t + c.overReaction!, 0),
        target: 0,
        cases: falsePositives.map((c) => c.id),
      },
    },
    assumptions: { agentMs: { ...SIMULATED_AGENT_MS }, humanApprovalMs: HUMAN_APPROVAL_MS },
    cases,
  };
}

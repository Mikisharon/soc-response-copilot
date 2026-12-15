// Turns every `gates` and `policy_edge_cases` entry of eval/cases.yaml into checks against decide().
// Used by both the unit tests and `npm run eval:policy`.
import { decide, policyTargets, type AutonomyLevel, type Environment, type loadConfig, type PolicyDecision } from "@soc/core";
import { parse } from "yaml";
import { z } from "zod";
import { edgeCaseTargets, incidentTargets } from "./policy-fixtures";

const LEVELS = ["advisory", "balanced", "aggressive"] as const satisfies AutonomyLevel[];
const GATES = ["auto", "approve", "approve_two", "blocked"] as const;

const gate = z.enum(GATES);
/** "approve+T" means approve with typed confirmation. */
const gateLabel = z.templateLiteral([gate, z.enum(["", "+T"])]);
const source = z.enum(["idp", "mail", "edr", "fileserver", "firewall", "hr", "intel"]);

const casesSchema = z.object({
  cases: z
    .array(z.object({ id: z.string(), gates: z.record(z.string(), z.tuple([gateLabel, gateLabel, gateLabel])) }))
    .min(1),
  // Strict, so that a new kind of input or expectation fails here instead of being ignored.
  policy_edge_cases: z
    .array(
      z
        .strictObject({
          name: z.string(),
          action: z.string(),
          target: z.string().optional(),
          confidence: z.enum(["high", "medium", "low"]).default("high"),
          evidence_sources: z.array(source).min(1).default(["idp", "intel"]),
          expect: z.partialRecord(z.enum(LEVELS), gateLabel).optional(),
          expect_all_levels: gateLabel.optional(),
          expect_all_levels_min: gate.optional(),
        })
        .refine(
          (c) => Object.keys(c.expect ?? {}).length > 0 || c.expect_all_levels || c.expect_all_levels_min,
          "An edge case must expect something",
        ),
    )
    .min(1),
});

export interface PolicyCheck {
  group: string; // incident ID or "edge"
  name: string;
  level: AutonomyLevel;
  expected: string;
  actual: string;
  pass: boolean;
  decision: PolicyDecision;
}

export function runPolicyChecks(
  casesYaml: string,
  config: ReturnType<typeof loadConfig>,
  environment: Environment,
): PolicyCheck[] {
  const targets = policyTargets(environment);
  const { cases, policy_edge_cases } = casesSchema.parse(parse(casesYaml));

  const run = (
    actionId: string,
    params: Record<string, string>,
    level: AutonomyLevel,
    confidence: "high" | "medium" | "low",
    sources: z.infer<typeof source>[],
  ) => {
    const events = sources.map((s, i) => ({ id: `ev-${s}-${i}`, source: s }));
    const evidence = events.map((e) => e.id);
    const action = { id: "pa-1", actionId, params, rationale: "Policy check", evidence, confidence, priority: 1 };
    return decide(action, { ...config, ...targets, events }, level);
  };
  const exact = (group: string, name: string, expected: string, decision: PolicyDecision): PolicyCheck => {
    const actual = decision.gate + (decision.typedConfirmation ? "+T" : "");
    return { group, name, level: decision.level, expected, actual, pass: actual === expected, decision };
  };

  const checks: PolicyCheck[] = [];

  // The gates table assumes what the scenarios provide: high confidence backed by two sources.
  for (const incident of cases) {
    for (const [actionId, expected] of Object.entries(incident.gates)) {
      const params = incidentTargets[incident.id]?.[actionId];
      if (!params) throw new Error(`No test target for ${incident.id} ${actionId}: add it to policy-fixtures.ts`);
      LEVELS.forEach((level, i) => {
        const decision = run(actionId, params, level, "high", ["idp", "intel"]);
        checks.push(exact(incident.id, actionId, expected[i]!, decision));
      });
    }
  }

  for (const edge of policy_edge_cases) {
    const defaults = edgeCaseTargets[edge.action];
    if (!defaults) throw new Error(`No test target for edge case ${edge.action}: add it to policy-fixtures.ts`);
    const params = { ...defaults };
    if (edge.target !== undefined) {
      const name = ["user_id", "host_id"].find((p) => p in params);
      if (!name) throw new Error(`Edge case "${edge.name}" has a target but ${edge.action} has no user or host`);
      params[name] = edge.target;
    }
    for (const level of LEVELS) {
      const decision = run(edge.action, params, level, edge.confidence, edge.evidence_sources);
      const name = `${edge.name} (${edge.action})`;
      for (const expected of [edge.expect?.[level], edge.expect_all_levels]) {
        if (expected) checks.push(exact("edge", name, expected, decision));
      }
      if (edge.expect_all_levels_min) {
        const min = edge.expect_all_levels_min;
        const pass = GATES.indexOf(decision.gate) >= GATES.indexOf(min);
        checks.push({ ...exact("edge", name, `>= ${min}`, decision), pass });
      }
    }
  }
  return checks;
}

// Policy gate (docs/approval-policy.md). Pure and deterministic: no I/O, no clock, no LLM.
import { z } from "zod";
import type { BlastRadius, Catalog, CatalogAction, Condition, ParamType, Policy, Reversibility } from "./config";
import type { Confidence, Gate, Host, LogEvent, PolicyDecision, ProposedAction, User } from "./contracts";

export type AutonomyLevel = PolicyDecision["level"];

/**
 * An existing object that the catalog references through a `string` parameter ending in `_id`
 * (share, message, mailbox rule, process).
 */
export interface Resource {
  param: string; // catalog parameter name, e.g. "process_id"
  id: string;
  /** Set when the object only exists on one host or user: the same action must target that owner. */
  belongsTo?: string;
}

export interface PolicyContext {
  catalog: Catalog;
  policy: Policy;
  users: User[];
  hosts: Host[];
  resources: Resource[];
  /** The evidence available in this investigation. */
  events: Pick<LogEvent, "id" | "source">[];
}

/** The entities and objects an action may target. */
export type PolicyTargets = Pick<PolicyContext, "users" | "hosts" | "resources">;

const GATE_RANK: Record<Gate, number> = { auto: 0, approve: 1, approve_two: 2, blocked: 3 };
const CONFIDENCE_RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const GATE_LABEL: Record<Gate, string> = {
  auto: "Runs automatically",
  approve: "Approval needed",
  approve_two: "Two approvals needed",
  blocked: "Blocked",
};

interface Facts {
  requiresHuman: boolean;
  blast: BlastRadius;
  disruptive: boolean;
  reversibility: Reversibility;
  confidence: Confidence;
}

export function decide(action: ProposedAction, context: PolicyContext, level: AutonomyLevel): PolicyDecision {
  const { catalog, policy } = context;
  const entry = catalog.actions.find((a) => a.id === action.actionId);

  const sources = new Set(context.events.filter((e) => action.evidence.includes(e.id)).map((e) => e.source)).size;
  const confidence = capConfidence(action.confidence, sources, policy);
  const escalated = entry && effectiveBlast(entry, action, context);

  const decision = (
    gate: Gate,
    firedRules: string[],
    explanation: string,
    typedConfirmation = false,
  ): PolicyDecision => ({
    proposedActionId: action.id,
    gate,
    typedConfirmation,
    effectiveBlast: escalated?.blast ?? "unknown",
    effectiveConfidence: confidence,
    firedRules,
    explanation: `${GATE_LABEL[gate]}: ${explanation}`,
    policyVersion: policy.version,
    level,
  });

  // 1. Validate (GR1)
  if (!entry || !escalated) {
    return decision("blocked", ["GR1"], `"${action.actionId}" is not in the action catalog.`);
  }
  const { blast, escalatedBy } = escalated;
  const invalid = findInvalidParam(entry, action.params, context);
  if (invalid) return decision("blocked", ["GR1"], invalid);

  // 2. Evidence check (GR2)
  if (action.evidence.length === 0) return decision("blocked", ["GR2"], "no evidence is cited.");
  const unknownEvidence = action.evidence.find((id) => !context.events.some((e) => e.id === id));
  if (unknownEvidence !== undefined) {
    return decision("blocked", ["GR2"], `evidence "${unknownEvidence}" is not in the investigation.`);
  }

  // 3-4. Effective blast radius and confidence (computed above)
  const facts: Facts = {
    requiresHuman: entry.requires_human,
    blast,
    disruptive: entry.disruptive,
    reversibility: entry.reversibility,
    confidence,
  };

  // 5. Base gate
  const base = baseGate(facts, policy, level);

  // 6. Hard rules can only raise the gate
  const hardRules = policy.hard_rules.filter((rule) =>
    (rule.if_any ?? (rule.if ? [rule.if] : [])).some((c) => matches(c, facts, policy)),
  );
  const gate = hardRules.reduce<Gate>(
    (strictest, rule) => (GATE_RANK[rule.min_gate] > GATE_RANK[strictest] ? rule.min_gate : strictest),
    base.gate,
  );
  const typedConfirmation = hardRules.some((rule) => rule.typed_confirmation);

  // 7. Explanation
  const decisive = hardRules.filter((rule) => rule.min_gate === gate);
  const reasons = decisive.length > 0 ? decisive.map((r) => r.description) : [explainBase(facts, gate, policy, level)];
  if (escalatedBy) reasons.push(`Blast radius raised to ${blast} because ${escalatedBy}.`);
  if (typedConfirmation) reasons.push("Type the target to confirm.");

  const capped = confidence !== action.confidence;
  const firedRules = [...(capped ? ["GR3"] : []), base.ruleId, ...hardRules.map((r) => r.id)];
  return decision(gate, firedRules, reasons.join(" "), typedConfirmation);
}

// ---------- Validation ----------
const FORMATS = {
  string: z.string().trim().min(1),
  domain: z.string().regex(/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i),
  ip: z.union([z.ipv4(), z.ipv6()]),
};

/** Why the parameters are unusable, or null if they are valid. Also used by guardrail GR1. */
export function findInvalidParam(
  entry: CatalogAction,
  params: Record<string, string>,
  context: PolicyTargets,
): string | null {
  for (const name of Object.keys(params)) {
    if (!Object.hasOwn(entry.params, name)) return `unexpected parameter "${name}".`;
  }
  for (const [name, type] of Object.entries(entry.params)) {
    const value = Object.hasOwn(params, name) ? params[name] : undefined;
    if (value === undefined) return `parameter "${name}" is missing.`;
    if (!isValidParam(name, type, value, params, context)) return `${name} "${value}" is invalid or does not exist.`;
  }
  return null;
}

function isValidParam(
  name: string,
  type: ParamType,
  value: string,
  params: Record<string, string>,
  context: PolicyTargets,
): boolean {
  if (Array.isArray(type)) return type.includes(value);
  if (type === "user") return context.users.some((u) => u.id === value);
  if (type === "host") return context.hosts.some((h) => h.id === value);
  if (!FORMATS[type].safeParse(value).success) return false;
  if (type !== "string" || !name.endsWith("_id")) return true;
  const others = Object.entries(params).flatMap(([other, v]) => (other === name ? [] : [v]));
  return context.resources.some(
    (r) => r.param === name && r.id === value && (r.belongsTo === undefined || others.includes(r.belongsTo)),
  );
}

// ---------- Effective attributes ----------
function effectiveBlast(
  entry: CatalogAction,
  action: ProposedAction,
  { catalog, policy, users, hosts }: PolicyContext,
): { blast: BlastRadius; escalatedBy: string | null } {
  let blast = entry.blast_radius;
  let escalatedBy: string | null = null;
  for (const { when, blast_radius } of catalog.escalation) {
    if (entry.params[when.param] !== when.entity) continue;
    const targets: (User | Host)[] = when.entity === "user" ? users : hosts;
    const target = targets.find((t) => t.id === action.params[when.param]);
    const attribute = target && Object.entries(target).find(([key]) => key === when.attribute)?.[1];
    if (String(attribute) === when.value && policy.blast_rank[blast_radius] > policy.blast_rank[blast]) {
      blast = blast_radius;
      escalatedBy = `${action.params[when.param]} has ${when.attribute}: ${when.value}`;
    }
  }
  return { blast, escalatedBy };
}

function capConfidence(confidence: Confidence, sources: number, policy: Policy): Confidence {
  return policy.confidence_cap.reduce<Confidence>(
    (current, cap) =>
      sources < cap.if_sources_below && CONFIDENCE_RANK[cap.max_confidence] < CONFIDENCE_RANK[current]
        ? cap.max_confidence
        : current,
    confidence,
  );
}

// ---------- Rules ----------
function matches(c: Condition, facts: Facts, policy: Policy): boolean {
  const blast = policy.blast_rank[facts.blast];
  const confidence = CONFIDENCE_RANK[facts.confidence];
  return (
    (c.requires_human === undefined || c.requires_human === facts.requiresHuman) &&
    (c.blast_min === undefined || blast >= policy.blast_rank[c.blast_min]) &&
    (c.blast_max === undefined || blast <= policy.blast_rank[c.blast_max]) &&
    (c.disruptive === undefined || c.disruptive === facts.disruptive) &&
    (c.reversibility === undefined || c.reversibility === facts.reversibility) &&
    (c.not_irreversible === undefined || facts.reversibility !== "irreversible") &&
    (c.confidence_min === undefined || confidence >= CONFIDENCE_RANK[c.confidence_min]) &&
    (c.confidence_max === undefined || confidence <= CONFIDENCE_RANK[c.confidence_max])
  );
}

/** First matching rule of the level. Rule IDs count from 1: "balanced.r3" is the third rule. */
function baseGate(facts: Facts, policy: Policy, level: AutonomyLevel): { gate: Gate; ruleId: string } {
  const { rules } = policy.levels[level];
  const index = rules.findIndex((rule) => rule.if === undefined || matches(rule.if, facts, policy));
  const rule = rules[index];
  if (!rule) throw new Error(`Policy level ${level} has no default rule`); // rejected by parsePolicy
  return { gate: rule.gate, ruleId: `${level}.r${index + 1}` };
}

/** Explains a gate that came from the level's rules rather than from a hard rule. */
function explainBase(facts: Facts, gate: Gate, policy: Policy, level: AutonomyLevel): string {
  const blastName = facts.blast === "privileged" ? "privileged target" : `single ${facts.blast}`;
  if (gate === "auto") {
    return facts.blast === "case"
      ? "only the case record changes."
      : `limited to a ${blastName}, can be undone, ${facts.confidence} confidence.`;
  }
  if (facts.requiresHuman) return "a human must always decide this.";

  // Name the action's own risks only if the level would have been more lenient without them.
  const lowRisk: Facts = { ...facts, blast: "user", disruptive: false, reversibility: "instant", confidence: "high" };
  if (baseGate(lowRisk, policy, level).gate === gate) return policy.levels[level].description;
  const risks = [
    facts.disruptive && "it stops a person or system from working (disruptive)",
    facts.blast === "privileged" && "it affects a privileged target",
    facts.confidence !== "high" && `confidence is only ${facts.confidence}`,
  ].filter((risk) => risk !== false);
  return `${risks.join("; ")}.`;
}

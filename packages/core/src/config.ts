// Loads and validates config/actions.yaml and config/policy.yaml.
// Strict on purpose: an unknown key or condition fails loading instead of being silently ignored by the gate.
import { parse } from "yaml";
import { z } from "zod";

const blastRadius = z.enum(["case", "session", "user", "device", "privileged", "org"]);
const reversibility = z.enum(["instant", "recoverable", "irreversible"]);
const confidence = z.enum(["high", "medium", "low"]);
const gate = z.enum(["auto", "approve", "approve_two", "blocked"]);

export type BlastRadius = z.infer<typeof blastRadius>;
export type Reversibility = z.infer<typeof reversibility>;

// ---------- Action catalog ----------
/** A parameter is a named type, or the list of values it may take. */
const paramType = z.union([z.enum(["string", "user", "host", "domain", "ip"]), z.array(z.string()).min(1)]);
export type ParamType = z.infer<typeof paramType>;

const catalogAction = z.strictObject({
  id: z.string().min(1),
  system: z.string().min(1),
  label: z.string().min(1),
  params: z.record(z.string(), paramType),
  blast_radius: blastRadius,
  reversibility,
  disruptive: z.boolean(),
  requires_human: z.boolean().default(false),
  undo: z.string().nullable(),
});
export type CatalogAction = z.infer<typeof catalogAction>;

// The catalog states escalations as a fixed sentence; any other wording is rejected, never skipped.
const ESCALATION = /^params\.(\w+) refers to a (user|host) with (\w+): (\w+)$/;
const escalation = z.strictObject({
  when: z.string().transform((text, ctx) => {
    const match = ESCALATION.exec(text);
    if (!match) {
      ctx.addIssue({ code: "custom", message: `Unsupported escalation condition: "${text}"` });
      return z.NEVER;
    }
    const [, param, entity, attribute, value] = match as unknown as [string, string, "user" | "host", string, string];
    return { param, entity, attribute, value };
  }),
  blast_radius: blastRadius,
});

const catalogSchema = z
  .strictObject({
    version: z.string().min(1),
    actions: z.array(catalogAction).min(1),
    escalation: z.array(escalation),
  })
  .superRefine((catalog, ctx) => {
    const ids = catalog.actions.map((a) => a.id);
    for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) {
      ctx.addIssue({ code: "custom", path: ["actions"], message: `Duplicate action ID: ${id}` });
    }
    // Catches a renamed parameter that would quietly disable an escalation.
    catalog.escalation.forEach(({ when }, i) => {
      if (!catalog.actions.some((a) => a.params[when.param] === when.entity)) {
        ctx.addIssue({
          code: "custom",
          path: ["escalation", i],
          message: `No action has a "${when.entity}" parameter named ${when.param}`,
        });
      }
    });
  });
export type Catalog = z.infer<typeof catalogSchema>;

// ---------- Policy ----------
const condition = z
  .strictObject({
    requires_human: z.boolean().optional(),
    blast_min: blastRadius.optional(),
    blast_max: blastRadius.optional(),
    disruptive: z.boolean().optional(),
    reversibility: reversibility.optional(),
    not_irreversible: z.literal(true).optional(),
    confidence_min: confidence.optional(),
    confidence_max: confidence.optional(),
  })
  .refine((c) => Object.keys(c).length > 0, "A condition must test something");
export type Condition = z.infer<typeof condition>;

const level = z.strictObject({
  description: z.string().min(1),
  rules: z
    .array(z.strictObject({ if: condition.optional(), gate }))
    .min(1)
    .refine(
      (rules) => rules.every((rule, i) => (rule.if === undefined) === (i === rules.length - 1)),
      "Exactly the last rule must have no condition, so that every action gets a gate",
    ),
});

const hardRule = z
  .strictObject({
    id: z.string().min(1),
    description: z.string().min(1),
    if: condition.optional(),
    if_any: z.array(condition).min(1).optional(),
    min_gate: gate,
    typed_confirmation: z.boolean().default(false),
  })
  .refine((r) => (r.if === undefined) !== (r.if_any === undefined), "A hard rule needs either if or if_any");

const policySchema = z.strictObject({
  version: z.string().min(1),
  blast_rank: z.record(blastRadius, z.number().int().nonnegative()),
  confidence_cap: z.array(
    z.strictObject({ if_sources_below: z.number().int().positive(), max_confidence: confidence }),
  ),
  levels: z.strictObject({ advisory: level, balanced: level, aggressive: level }),
  default_level: z.enum(["advisory", "balanced", "aggressive"]),
  hard_rules: z.array(hardRule).min(1),
});
export type Policy = z.infer<typeof policySchema>;

// ---------- Loaders ----------
function parseConfig<T extends z.ZodType>(name: string, schema: T, yamlText: string): z.infer<T> {
  const result = schema.safeParse(parse(yamlText));
  if (!result.success) throw new Error(`Invalid ${name}:\n${z.prettifyError(result.error)}`);
  return result.data;
}

export const parseCatalog = (yamlText: string): Catalog => parseConfig("config/actions.yaml", catalogSchema, yamlText);
export const parsePolicy = (yamlText: string): Policy => parseConfig("config/policy.yaml", policySchema, yamlText);

/** Reads both files through the injected reader, which receives repo-relative paths. */
export function loadConfig(readText: (path: string) => string): { catalog: Catalog; policy: Policy } {
  return {
    catalog: parseCatalog(readText("config/actions.yaml")),
    policy: parsePolicy(readText("config/policy.yaml")),
  };
}

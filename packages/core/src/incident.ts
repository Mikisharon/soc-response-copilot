// Loads data/incidents/*.json.
import { z } from "zod";
import type { Incident } from "./contracts";

/** Log fields whose text an attacker can choose. Wherever they appear they must be marked untrusted (GR5). */
export const ATTACKER_CONTROLLED_FIELDS = [
  "subject", "sender", "senderDomain", "url", "userAgent", "ruleName", "forwardTo",
  "processName", "commandLine", "fileName", "newExtension",
];

const source = z.enum(["idp", "mail", "edr", "fileserver", "firewall", "hr", "intel"]);

const logEvent = z
  .strictObject({
    id: z.string().regex(/^ev-[a-z]+-\d+$/),
    source,
    time: z.iso.datetime(),
    type: z.string().min(1),
    fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
    untrustedFields: z.array(z.string()),
  })
  .superRefine((event, ctx) => {
    for (const name of event.untrustedFields) {
      if (!(name in event.fields)) {
        ctx.addIssue({ code: "custom", message: `${event.id}: untrusted field "${name}" does not exist` });
      }
    }
    for (const name of ATTACKER_CONTROLLED_FIELDS) {
      if (name in event.fields && !event.untrustedFields.includes(name)) {
        ctx.addIssue({ code: "custom", message: `${event.id}: "${name}" must be listed in untrustedFields` });
      }
    }
  });

const incidentSchema: z.ZodType<Incident> = z.strictObject({
  id: z.string().regex(/^INC-\d+$/),
  title: z.string().min(1),
  createdAt: z.iso.datetime(),
  alerts: z
    .array(
      z.strictObject({ id: z.string(), source, rule: z.string(), time: z.iso.datetime(), entities: z.array(z.string()) }),
    )
    .min(1),
  events: z.array(logEvent).min(1),
  startHere: z.boolean().optional(),
});

export function parseIncident(json: string): Incident {
  const result = incidentSchema.safeParse(JSON.parse(json));
  if (!result.success) throw new Error(`Invalid incident:\n${z.prettifyError(result.error)}`);
  return result.data;
}

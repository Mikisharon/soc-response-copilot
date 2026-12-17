import type { AuditEvent, Level, Role } from "./types";

export const LEVELS: Level[] = ["advisory", "balanced", "aggressive"];
export const levelName = (l: string) => l[0]!.toUpperCase() + l.slice(1);
export const roleName = (r: Role) => (r === "lead" ? "SOC Lead" : "Analyst");

export const actorName = (actor: AuditEvent["actor"], detail = ""): string => {
  if (actor === "ai") {
    const policy = /by AI \(policy: (\w+)\)/.exec(detail)?.[1];
    return policy ? `AI (policy: ${policy})` : "AI";
  }
  return { analyst: "Analyst", lead: "SOC Lead", system: "Policy gate" }[actor];
};

/** Times in the data are UTC; show them as such so they match the evidence. */
export const utcTime = (iso: string) => `${iso.slice(11, 16)}`;
export const utcDateTime = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

export const BLAST_TEXT: Record<string, string> = {
  case: "Case only", session: "One session", user: "One user", device: "One device", privileged: "Privileged target", org: "Whole company",
};
export const REVERSIBILITY_TEXT: Record<string, string> = {
  instant: "One-click undo", recoverable: "Undo with side effects", irreversible: "Irreversible",
};
export const GATE_TEXT = { auto: "Runs automatically", approve: "Needs approval", approve_two: "Two-person approval", blocked: "Blocked" };

export const target = (params: Record<string, string>) =>
  Object.entries(params).filter(([k]) => k !== "text" && k !== "reason").map(([, v]) => v).join(" · ");

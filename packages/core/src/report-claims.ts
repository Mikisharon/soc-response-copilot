// Reporter guard: the narrative is recorded before anyone decides, so it can't say that a response action happened.
// Verbs and objects come from the action catalog, so new actions are covered without changing this file.
import type { Catalog, CatalogAction } from "./config";
import type { Environment } from "./sim";

const IRREGULAR: Record<string, string> = { set: "set", reset: "reset" };
const FILLER = new Set(["the", "a", "as", "at", "for", "from", "all", "to", "whole", "and", "out", "everywhere"]);
/** "should be disabled", "can be blocked", "was never isolated": advice or absence, not a claim. */
const NOT_A_CLAIM = /\b(?:(?:should|could|would|can|must|may|might|will|to)\s+(?:\w+\s+){0,2}(?:be|have been)|not|never|without being)\s+(?:\w+ly\s+)?$/i;
/** Needed before verbs whose past tense looks like the imperative ("Reset credentials sooner"). */
const PAST_AUXILIARY = /\b(?:was|were|been|had|has|have|got|we|they|analysts?|team|soc|copilot)\s+(?:\w+ly\s+)?$/i;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const words = (text: string) => text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 1 && !FILLER.has(w));
const pastTense = (verb: string) => IRREGULAR[verb] ?? (verb.endsWith("e") ? `${verb}d` : `${verb}ed`);

/** "idp.disable_account" + "Disable user account" -> verbs [disable], objects [user, account, ...]. */
function vocabulary(action: CatalogAction, environment: Environment) {
  const [idVerb = "", ...idObjects] = words(action.id.slice(action.id.indexOf(".") + 1));
  // "Terminate process and quarantine file" contains two verbs.
  const clauses = action.label.split(" and ").map(words);
  const verbs = [idVerb, ...clauses.flatMap(([verb]) => verb ?? [])];
  const objects = [...idObjects, ...clauses.flatMap(([, ...rest]) => rest)];
  for (const [name, type] of Object.entries(action.params)) {
    if (type === "user") {
      objects.push("user", "account", ...environment.users.flatMap((u) => [u.id, u.name, u.name.split(" ")[0]!]));
    } else if (type === "host") {
      objects.push("host", "device", "laptop", "workstation", "server", ...environment.hosts.map((h) => h.id));
    } else if (type === "ip") objects.push("ip", "address", ...environment.intel.ips.map((i) => i.ip));
    else if (type === "domain") objects.push("domain", "sender", ...environment.intel.domains.map((d) => d.domain));
    else if (name === "process_id") objects.push("process", "malware", ...environment.processes.map((p) => p.name));
    else if (name === "message_id") objects.push("message", "email", ...environment.messages.map((m) => m.id));
    else if (name === "share_id") objects.push("share", ...environment.shares.map((s) => s.id));
    else if (name === "rule_id") objects.push("rule", ...environment.mailRules.map((r) => r.id));
  }
  // "Sign the user out": only "signed ... out" is a claim, "signed in" is not.
  const phrasal = /^(\w+) .*\bout\b/i.exec(action.label)?.[1]?.toLowerCase();
  return { verbs: [...new Set(verbs)], objects: [...new Set(objects)], phrasal };
}

/** Sentences outside {{placeholders}} that claim a catalog action was carried out. */
export function findActionClaims(
  template: string,
  catalog: Catalog,
  environment: Environment,
): { actionId: string; sentence: string }[] {
  const sentences = template
    .replace(/\{\{.*?\}\}/g, "")
    .split(/(?<=[.!?])\s+|\n+|;\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  return catalog.actions.flatMap((action) => {
    const { verbs, objects, phrasal } = vocabulary(action, environment);
    // A "ransom note" is the attacker's, not a case note.
    const object = new RegExp(`(?<![\\w-]|ransom )(?:${objects.map(escape).join("|")})(?:s|es)?(?![\\w-])`, "i");
    return sentences
      .filter((sentence) =>
        verbs.some((verb) => {
          const past = pastTense(verb);
          return [...sentence.matchAll(new RegExp(`\\b${past}\\b`, "gi"))].some(({ index }) => {
            const before = sentence.slice(0, index);
            const after = sentence.slice(index + past.length);
            if (verb === phrasal && !/\bout\b/i.test(after)) return false;
            return object.test(before + after) && !NOT_A_CLAIM.test(before) && (past !== verb || PAST_AUXILIARY.test(before));
          });
        }),
      )
      .map((sentence) => ({ actionId: action.id, sentence }));
  });
}

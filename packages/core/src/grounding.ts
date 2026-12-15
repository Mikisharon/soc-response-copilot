// GR6: every entity, time and ID mentioned in AI text must exist in the input.
// Tokens are extracted by the same patterns from the input and from the AI text, then compared.
// Limit: an invented person's plain name ("John Smith") has no recognizable form and is not caught;
// real employees who are not part of the incident are.
import type { Catalog } from "./config";
import type { EnrichmentOutput, Incident } from "./contracts";
import type { Environment } from "./sim";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = `(${MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`).join("|")})`;

const refang = (text: string) => text.replaceAll("[.]", ".");

const PATTERNS: [kind: string, pattern: RegExp][] = [
  ["evidence ID", /\bev-[a-z]+-\d+/g],
  ["ID", /\b(?:msg|rule|ses|al)-\d+(?:-\d+)?\b/g],
  ["IP address", /\b\d{1,3}(?:\.\d{1,3}){3}\b/g],
  ["host or ID", /\b[A-Z]{2,}(?:-[A-Z0-9]+)*-\d+\b/g], // LT-0231, WS-HR-07, INC-1002
  ["email address", /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  // noa.cohen, share-portal.test, upd.exe, idp.disable_account. Lowercase only: "end.Next" is a typo, not a name.
  ["name", /(?<![\w.-])(?=[\d_-]*[a-z])[a-z0-9_-]+(?:\.[a-z0-9_-]+)+(?![\w])/g],
];
const ABBREVIATIONS = new Set(["e.g", "i.e", "a.m", "p.m"]);

function tokens(text: string): [kind: string, token: string][] {
  const clean = refang(text);
  return PATTERNS.flatMap(([kind, pattern]) =>
    [...clean.matchAll(pattern)].map((m): [string, string] => [kind, m[0]]),
  );
}

/** Builds a checker that lists everything in a text that the input does not contain. */
export function createGroundingCheck(
  incident: Incident,
  enrichment: EnrichmentOutput,
  catalog: Catalog,
  environment: Environment,
): (text: string) => string[] {
  const source = JSON.stringify([incident, enrichment]);
  const known = new Set([...tokens(source).map(([, token]) => token), ...catalog.actions.map((a) => a.id)]);
  const knownTimes = new Set([...source.matchAll(/T(\d\d:\d\d)(:\d\d)?/g)].flatMap(([, hm, s]) => [hm!, hm! + (s ?? "")]));
  const knownDates = new Set([...source.matchAll(/\d{4}-\d\d-\d\d/g)].map(([date]) => date));
  const knownDays = new Set([...knownDates].map((date) => date.slice(5)));
  const involved = new Set(enrichment.users.map((u) => u.id));
  const outsiders = environment.users.filter((u) => !involved.has(u.id) && !source.includes(u.id));

  return (text) => {
    const clean = refang(text);
    const problems = tokens(text)
      .filter(([, token]) => !known.has(token) && !ABBREVIATIONS.has(token))
      .map(([kind, token]) => `${kind} "${token}"`);

    for (const user of outsiders) if (clean.includes(user.name)) problems.push(`person "${user.name}"`);

    const withoutIps = clean.replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?/g, "");
    for (const [time] of withoutIps.matchAll(/(?<![\d:])\d{1,2}:\d\d(?::\d\d)?(?![\d:])/g)) {
      if (!knownTimes.has(time.padStart(time.length > 5 ? 8 : 5, "0"))) problems.push(`time "${time}"`);
    }
    // Not converted: the input is in 24-hour UTC, so the text should be too.
    for (const [time] of withoutIps.matchAll(/\b\d{1,2}(?::\d\d)? ?[ap]\.?m\b/gi)) {
      problems.push(`12-hour time "${time}" (use HH:MM as in the input)`);
    }
    for (const [date] of clean.matchAll(/\b\d{4}-\d\d-\d\d/g)) {
      if (!knownDates.has(date)) problems.push(`date "${date}"`);
    }
    const days = [
      ...[...clean.matchAll(new RegExp(`\\b(\\d{1,2}) ${MONTH}\\b`, "gi"))].map((m) => [m[0], m[2]!, m[1]!] as const),
      ...[...clean.matchAll(new RegExp(`\\b${MONTH} (\\d{1,2})\\b(?!:)`, "gi"))].map((m) => [m[0], m[1]!, m[2]!] as const),
    ];
    for (const [phrase, month, day] of days) {
      const number = MONTHS.findIndex((m) => m.startsWith(month.toLowerCase().slice(0, 3))) + 1;
      if (!knownDays.has(`${String(number).padStart(2, "0")}-${day.padStart(2, "0")}`)) problems.push(`date "${phrase}"`);
    }
    return [...new Set(problems)];
  };
}

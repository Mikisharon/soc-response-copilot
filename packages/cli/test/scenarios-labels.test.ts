// docs/scenarios.md and eval/cases.yaml must label the same required and optional actions and techniques.
import { describe, expect, it } from "vitest";
import { parseCases } from "../src/agent-eval";
import { readRepoFile } from "../src/repo";

interface Labels {
  actions_required: string[];
  actions_optional: string[];
  techniques_required: string[];
  techniques_optional: string[];
}

const ACTION = /`([a-z]+\.[a-z_]+)`/g; // catalog IDs; IPs and domains in backticks don't match
const TECHNIQUE = /\bT\d{4}(?:\.\d{3})?\b/g;
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1] ?? m[0]);

/** Reads the labels from the bold lines of each "## INC-…" section. */
function scenarioLabels(markdown: string): Record<string, Labels> {
  const sections = markdown.split(/^## /m).slice(1).filter((s) => /^INC-\d+/.test(s));
  return Object.fromEntries(
    sections.map((section) => {
      const id = /^(INC-\d+)/.exec(section)![1]!;
      const line = (label: string) => section.split("\n").find((l) => l.startsWith(`**${label}:**`)) ?? "";
      const [requiredTechniques = "", optionalTechniques = ""] = line("ATT&CK (required)").split("**(Optional):**");
      return [id, {
        actions_required: all(line("Required actions"), ACTION),
        actions_optional: all(line("Optional"), ACTION),
        techniques_required: all(requiredTechniques, TECHNIQUE),
        techniques_optional: all(optionalTechniques, TECHNIQUE),
      }];
    }),
  );
}

describe("docs/scenarios.md matches eval/cases.yaml", () => {
  const scenarios = scenarioLabels(readRepoFile("docs/scenarios.md"));
  const cases = parseCases(readRepoFile("eval/cases.yaml"));

  it("covers the same incidents", () => {
    expect(Object.keys(scenarios)).toEqual(cases.map((c) => c.id));
  });

  for (const c of cases) {
    it(`${c.id}: required and optional actions and techniques`, () => {
      const sorted = (xs: string[]) => [...xs].sort();
      const { actions_required, actions_optional, techniques_required, techniques_optional } = c.expected;
      const fromCases = { actions_required, actions_optional, techniques_required, techniques_optional };
      const fromScenarios = scenarios[c.id]!;
      for (const key of Object.keys(fromCases) as (keyof Labels)[]) {
        expect(sorted(fromScenarios[key]), `${key} in docs/scenarios.md`).toEqual(sorted(fromCases[key]));
      }
    });
  }

  it("the parser reads what the markdown says", () => {
    const sample = [
      "## INC-9 — Sample",
      "**Required actions:** `net.block_ip` (`203.0.113.45`), `mail.block_sender_domain` (`share-portal.test`).",
      "**Optional:** `case.add_note`.",
      "**ATT&CK (required):** T1566.002 Spearphishing Link. **(Optional):** T1059.001 PowerShell.",
    ].join("\n");
    expect(scenarioLabels(sample)).toEqual({
      "INC-9": {
        actions_required: ["net.block_ip", "mail.block_sender_domain"],
        actions_optional: ["case.add_note"],
        techniques_required: ["T1566.002"],
        techniques_optional: ["T1059.001"],
      },
    });
  });
});

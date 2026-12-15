import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadConfig, parseCatalog, parsePolicy } from "../src";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const catalogYaml = read("config/actions.yaml");
const policyYaml = read("config/policy.yaml");

/** Replaces text and fails if it was not there, so a test can't pass by accident. */
function edit(text: string, from: string, to: string): string {
  expect(text).toContain(from);
  return text.replace(from, to);
}

describe("config loaders", () => {
  it("loads the real files", () => {
    const { catalog, policy } = loadConfig(read);
    expect(catalog.version).toMatch(/^catalog-v/);
    expect(policy.version).toMatch(/^policy-v/);
    expect(catalog.escalation.map((e) => e.when)).toEqual([
      { param: "user_id", entity: "user", attribute: "vip", value: "true" },
      { param: "host_id", entity: "host", attribute: "role", value: "server" },
    ]);
  });

  it.each([
    ["unknown blast radius", "blast_radius: org", "blast_radius: planet"],
    ["unknown parameter type", "{ ip: ip }", "{ ip: address }"],
    ["misspelled attribute", "    requires_human: true", "    require_human: true"],
    ["duplicate action ID", "id: case.set_severity", "id: case.add_note"],
    ["unsupported escalation wording", "refers to a user with", "is a user with"],
    ["escalation on an unused parameter", "params.host_id refers", "params.device_id refers"],
  ])("rejects a catalog with %s", (_, from, to) => {
    expect(() => parseCatalog(edit(catalogYaml, from, to))).toThrow("Invalid config/actions.yaml");
  });

  it.each([
    ["unknown condition", "confidence_min: high", "min_confidence: high"],
    ["unknown gate", "min_gate: approve_two", "min_gate: approve_three"],
    ["missing blast rank", ", org: 4", ""],
    ["rule after the default rule", "      - gate: approve\n", "      - gate: approve\n      - gate: auto\n"],
    ["hard rule without a condition", "    if: { blast_min: org }\n", ""],
    ["empty condition", "if: { blast_min: org }", "if: {}"],
  ])("rejects a policy with %s", (_, from, to) => {
    expect(() => parsePolicy(edit(policyYaml.replaceAll("\r\n", "\n"), from, to))).toThrow("Invalid config/policy.yaml");
  });
});

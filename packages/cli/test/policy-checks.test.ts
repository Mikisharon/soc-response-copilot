import { loadConfig } from "@soc/core";
import { describe, expect, it } from "vitest";
import { runPolicyChecks } from "../src/policy-checks";
import { readRepoFile } from "../src/repo";

const config = loadConfig(readRepoFile);
const casesYaml = readRepoFile("eval/cases.yaml");

describe("eval/cases.yaml policy expectations", () => {
  it.each(runPolicyChecks(casesYaml, config))("$group $name at $level: $expected", (check) => {
    expect(check.pass, `got ${check.actual}: ${check.decision.explanation}`).toBe(true);
  });

  it("reports a wrong expectation as a failure", () => {
    const wrong = casesYaml.replace("approve_two+T, approve_two+T", "approve_two+T, approve");
    const failed = runPolicyChecks(wrong, config).filter((c) => !c.pass);
    expect(failed.map((c) => `${c.name} ${c.level}`)).toEqual(["mail.purge_message balanced"]);
  });
});

import { loadConfig, parseEnvironment } from "@soc/core";
import { describe, expect, it } from "vitest";
import { runPolicyChecks } from "../src/policy-checks";
import { readRepoFile } from "../src/repo";

const config = loadConfig(readRepoFile);
const environment = parseEnvironment(readRepoFile("data/environment.json"));
const casesYaml = readRepoFile("eval/cases.yaml");

describe("eval/cases.yaml policy expectations", () => {
  it.each(runPolicyChecks(casesYaml, config, environment))("$group $name at $level: $expected", (check) => {
    expect(check.pass, `got ${check.actual}: ${check.decision.explanation}`).toBe(true);
  });

  it("reports a wrong expectation as a failure", () => {
    const wrong = casesYaml.replace("approve_two+T, approve_two+T", "approve_two+T, approve");
    const failed = runPolicyChecks(wrong, config, environment).filter((c) => !c.pass);
    expect(failed.map((c) => `${c.name} ${c.level}`)).toEqual(["mail.purge_message balanced"]);
  });
});

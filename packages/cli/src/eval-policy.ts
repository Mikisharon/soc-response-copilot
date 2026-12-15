// npm run eval:policy — evaluation layer 1 (eval/README.md). Exits non-zero unless every check passes.
import { loadConfig, parseEnvironment } from "@soc/core";
import { runPolicyChecks } from "./policy-checks";
import { readRepoFile } from "./repo";

const config = loadConfig(readRepoFile);
const checks = runPolicyChecks(readRepoFile("eval/cases.yaml"), config, parseEnvironment(readRepoFile("data/environment.json")));

console.log(`Policy evaluation: ${config.catalog.version}, ${config.policy.version}`);
let heading = "";
for (const c of checks) {
  const current = `${c.group}  ${c.name}`;
  if (current !== heading) console.log(`\n${(heading = current)}`);
  const result = c.pass ? "PASS" : `FAIL (expected ${c.expected})`;
  console.log(`  ${c.level.padEnd(11)}${c.actual.padEnd(14)}${result}  [${c.decision.firedRules.join(", ")}]`);
}

const failed = checks.filter((c) => !c.pass).length;
console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
if (failed > 0) process.exitCode = 1;

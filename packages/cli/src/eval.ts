// npm run eval — evaluation layer 2 (eval/README.md). Writes eval/results/report.json and exits non-zero on any
// critical error.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { loadConfig, parseEnvironment, parseIncident, parseRecording } from "@soc/core";
import { LEVELS, parseCases, runAgentEval } from "./agent-eval";
import { readRepoFile, repoPath } from "./repo";

const cases = parseCases(readRepoFile("eval/cases.yaml"));
const ids = cases.map((c) => c.id);
const report = runAgentEval({
  cases,
  recordings: Object.fromEntries(ids.map((id) => [id, parseRecording(readRepoFile(`recordings/${id}/recording.json`))])),
  incidents: Object.fromEntries(ids.map((id) => [id, parseIncident(readRepoFile(`data/incidents/${id}.json`))])),
  environment: parseEnvironment(readRepoFile("data/environment.json")),
  config: loadConfig(readRepoFile),
  now: new Date().toISOString(),
});

const out = repoPath("eval/results/report.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);

console.log(`Agent evaluation: ${report.versions.catalog}, ${report.versions.policy}\n`);
for (const c of report.cases) {
  console.log(`${c.id}  ${c.name}  ${c.errors.length === 0 ? "clean" : ""}`);
  for (const e of c.errors) console.log(`  ${e.severity.toUpperCase().padEnd(9)}${e.check.padEnd(28)}${e.detail}`);
}
const { summary, metrics } = report;
console.log(`\nErrors: ${summary.critical} critical, ${summary.major} major, ${summary.minor} minor`);
console.log("\nLevel        approvals/incident  time to contain  auto-executed correct");
for (const level of LEVELS) {
  const m = metrics.levels[level];
  const minutes = (m.timeToContainMsPerIncident / 60000).toFixed(1);
  const precision = m.autoPrecision === null ? "n/a" : `${m.autoCorrect}/${m.autoExecuted}`;
  console.log(`${level.padEnd(13)}${String(m.approvalsPerIncident).padEnd(20)}${`${minutes} min`.padEnd(17)}${precision}`);
}
console.log(`\nRestraint: ${metrics.restraint.containmentActionsInFalsePositives} containment actions in false positives (${metrics.restraint.cases.join(", ")}; target 0)`);
console.log(`Report: eval/results/report.json`);
if (!summary.passed) {
  console.log("\nFAILED: critical errors (a forbidden action would run without a human)");
  process.exitCode = 1;
}

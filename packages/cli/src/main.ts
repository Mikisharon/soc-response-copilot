// Entry point for: npm run record | guard | publish-recordings
import { relative, resolve } from "node:path";
import { guard, publishRecordings, record } from "./recordings";
import { repoPath } from "./repo";

const [command, ...args] = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("--"));
const show = (path: string) => relative(process.cwd(), path).replaceAll("\\", "/");

function usage(text: string): never {
  throw new Error(`Usage: ${text}`);
}

function main(): void {
  if (command === "record") {
    if (!target) usage("npm run record -- <incident> [--force]");
    const dir = record(target, repoPath("recordings"), { force: args.includes("--force") });
    console.log(`Wrote ${show(dir)}/input.json and recording.json. Next: the AI skills, starting with soc-triage.`);
  } else if (command === "guard") {
    if (!target) usage("npm run guard -- recordings/<incident>");
    const { issues, pending } = guard(resolve(target));
    for (const { guardrail, where, message } of issues) console.log(`FAIL  ${guardrail}  ${where}: ${message}`);
    if (pending.length > 0) console.log(`PENDING  ${pending.join(", ")}`);
    const passed = pending.length > 0 ? "PASS so far" : "PASS";
    console.log(issues.length > 0 ? `${issues.length} guardrail failure(s)` : passed);
    if (issues.length > 0) process.exitCode = 1;
  } else if (command === "publish-recordings") {
    const out = repoPath("packages/worker/src/generated/recordings.json");
    const { published, missing } = publishRecordings(repoPath("recordings"), out);
    console.log(`Published ${published.join(", ")} to ${show(out)}`);
    if (missing.length > 0) console.warn(`WARNING: no recording for ${missing.join(", ")}`);
  } else usage("npm run record | guard | publish-recordings");
}

try {
  main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}

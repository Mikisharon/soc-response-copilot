// Prepares the static data the web app bundles, so the How it works and Evaluation pages work on GitHub Pages
// without the Worker:
//   - src/generated/config.json      config/actions.yaml and config/policy.yaml as JSON (read-only, for display)
//   - src/generated/eval-report.json eval/results/report.json (gitignored at the repo root, so it is produced here)
// With --eval (the build), `npm run eval` runs first; it exits non-zero on a critical error, which stops the build.
// Without it (dev), eval runs only when there is no report yet.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const out = fileURLToPath(new URL("../src/generated/", import.meta.url));
const report = `${root}eval/results/report.json`;

if (process.argv.includes("--eval") || !existsSync(report)) {
  console.log("Running npm run eval for the Evaluation page…");
  const run = spawnSync("npm run eval", { cwd: root, stdio: "inherit", shell: true });
  if (run.status !== 0) {
    console.error("npm run eval failed: the web app is not built from recordings with critical errors.");
    process.exit(run.status ?? 1);
  }
}

mkdirSync(out, { recursive: true });
const yaml = (path) => parse(readFileSync(`${root}${path}`, "utf8"));
writeFileSync(`${out}config.json`, `${JSON.stringify({ catalog: yaml("config/actions.yaml"), policy: yaml("config/policy.yaml") }, null, 2)}\n`);
writeFileSync(`${out}eval-report.json`, readFileSync(report, "utf8"));
console.log("Wrote web/src/generated/config.json and eval-report.json");

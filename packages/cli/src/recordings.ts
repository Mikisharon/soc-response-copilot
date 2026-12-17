// The record, guard and publish-recordings commands as functions. Output directories are parameters so tests can use
// a temporary folder; company data, incidents and config always come from the repository.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  buildInput, buildRecording, guardRecording, parseCatalog, parseEnvironment, parseIncident, parseRecording, sameJson,
  type GuardResult, type Recording,
} from "@soc/core";
import { readRepoFile, repoPath } from "./repo";

const SKILLS = ["soc-triage", "soc-investigator", "soc-response-planner", "soc-reporter"];

const writeJson = (path: string, value: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

function loadSources(incidentId: string) {
  if (!/^INC-\d+$/.test(incidentId) || !existsSync(repoPath(`data/incidents/${incidentId}.json`))) {
    throw new Error(`Unknown incident "${incidentId}": there is no data/incidents/${incidentId}.json`);
  }
  return {
    incident: parseIncident(readRepoFile(`data/incidents/${incidentId}.json`)),
    environment: parseEnvironment(readRepoFile("data/environment.json")),
    catalog: parseCatalog(readRepoFile("config/actions.yaml")),
  };
}

/** Identifies the exact skill text a recording was made with. Line endings don't matter. */
const skillVersion = (skill: string) =>
  `sha256:${createHash("sha256")
    .update(readRepoFile(`.claude/skills/${skill}/SKILL.md`).replaceAll("\r\n", "\n"))
    .digest("hex")
    .slice(0, 12)}`;

/** Runs the code agents and writes <recordingsDir>/<incident>/{input,recording}.json. */
export function record(incidentId: string, recordingsDir: string, options: { force: boolean }): string {
  const { incident, environment, catalog } = loadSources(incidentId);
  const dir = join(recordingsDir, incidentId);
  const recordingPath = join(dir, "recording.json");
  if (!options.force && existsSync(recordingPath) && hasAiOutput(readFileSync(recordingPath, "utf8"))) {
    throw new Error(`${recordingPath} already contains AI output. Use --force to discard it and start over.`);
  }

  const start = performance.now();
  const input = buildInput(incident, environment);
  input.enrichment.durationMs = Math.round(performance.now() - start);

  writeJson(join(dir, "input.json"), input);
  writeJson(
    recordingPath,
    buildRecording(input, {
      generatedAt: new Date().toISOString(),
      catalogVersion: catalog.version,
      promptVersions: Object.fromEntries(SKILLS.map((skill) => [skill, skillVersion(skill)])),
    }),
  );
  return dir;
}

/** An unreadable file counts as AI output: it may be a half-finished step worth keeping. */
function hasAiOutput(json: string): boolean {
  try {
    const { triage, investigator, planner, reporterTemplate } = parseRecording(json);
    return triage.aiGenerated || investigator.data !== null || planner.data !== null || reporterTemplate !== "";
  } catch {
    return true;
  }
}

/** Checks one recording folder. Throws if the files can't be read or have the wrong shape. */
export function guard(dir: string): GuardResult & { recording: Recording } {
  const context = loadSources(basename(dir));
  const recording = parseRecording(readFileSync(join(dir, "recording.json"), "utf8"));
  const result = guardRecording(recording, context);

  // The AI steps must have read the current data with untrusted text wrapped.
  const input = JSON.parse(readFileSync(join(dir, "input.json"), "utf8"));
  const expected = buildInput(context.incident, context.environment);
  if (input?.enrichment) input.enrichment.durationMs = expected.enrichment.durationMs;
  if (!sameJson(input, expected)) {
    result.issues.push({ guardrail: "integrity", where: "input.json", message: "differs from the code output; run record again" });
  }
  return { ...result, recording };
}

/** Everything the Worker serves, in one JSON file that both Wrangler and Vitest can import. */
export interface WorkerBundle {
  recordings: Record<string, Recording>;
  incidents: Record<string, unknown>; // only incidents with a recording
  environment: unknown;
  config: { actionsYaml: string; policyYaml: string };
}

/**
 * Writes the Worker bundle: recordings plus the data and config they were checked against.
 * Publishes nothing unless every recording is complete and clean.
 */
export function publishRecordings(recordingsDir: string, outFile: string): { published: string[]; missing: string[] } {
  const ids = existsSync(recordingsDir)
    ? readdirSync(recordingsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
    : [];
  if (ids.length === 0) throw new Error(`No recordings in ${recordingsDir}`);

  const problems: string[] = [];
  const recordings: Record<string, Recording> = {};
  for (const id of ids) {
    try {
      const { issues, pending, recording } = guard(join(recordingsDir, id));
      if (issues.length > 0) problems.push(`${id}: ${issues.length} guardrail failure(s); run guard for details`);
      if (pending.length > 0) problems.push(`${id}: not finished (${pending.join(", ")})`);
      recordings[id] = recording;
    } catch (error) {
      problems.push(`${id}: ${(error as Error).message}`);
    }
  }
  if (problems.length > 0) throw new Error(`Nothing was published:\n${problems.map((p) => `  ${p}`).join("\n")}`);

  const bundle: WorkerBundle = {
    recordings,
    incidents: Object.fromEntries(ids.map((id) => [id, JSON.parse(readRepoFile(`data/incidents/${id}.json`))])),
    environment: JSON.parse(readRepoFile("data/environment.json")),
    config: { actionsYaml: readRepoFile("config/actions.yaml"), policyYaml: readRepoFile("config/policy.yaml") },
  };
  writeJson(outFile, bundle);
  const incidents = readdirSync(repoPath("data/incidents")).map((f) => basename(f, ".json"));
  return { published: ids, missing: incidents.filter((id) => !ids.includes(id)) };
}

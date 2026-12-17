// The published recordings, incidents, company data and config (npm run publish-recordings).
import {
  parseCatalog, parseEnvironment, parseIncident, parsePolicy, parseRecording, type Environment, type ExecutorContext,
  type Recording,
} from "@soc/core";
import bundle from "./generated/bundle.json";

export interface Data {
  ctx: ExecutorContext;
  recordings: Record<string, Recording>;
  environment: Environment;
}

let cached: Data | null = null;

/** Parsed and validated once per Worker instance. */
export function data(): Data {
  cached ??= {
    ctx: {
      catalog: parseCatalog(bundle.config.actionsYaml),
      policy: parsePolicy(bundle.config.policyYaml),
      incidents: Object.fromEntries(Object.entries(bundle.incidents).map(([id, i]) => [id, parseIncident(JSON.stringify(i))])),
    },
    recordings: Object.fromEntries(Object.entries(bundle.recordings).map(([id, r]) => [id, parseRecording(JSON.stringify(r))])),
    environment: parseEnvironment(JSON.stringify(bundle.environment)),
  };
  return cached;
}

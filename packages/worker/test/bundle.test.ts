// The Worker bundle must match recordings/: a re-recorded incident that was not published serves a stale plan.
// Fix a failure with `npm run publish-recordings`.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { Recording } from "@soc/core";
import bundle from "../src/generated/bundle.json";

const recordingsDir = fileURLToPath(new URL("../../../recordings/", import.meta.url));
const ids = readdirSync(recordingsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const published = bundle.recordings as unknown as Record<string, Recording>;
const onDisk = (id: string): Recording => JSON.parse(readFileSync(`${recordingsDir}${id}/recording.json`, "utf8"));

describe("generated bundle.json matches recordings/ (run npm run publish-recordings)", () => {
  it("publishes exactly the recorded incidents", () => {
    expect(Object.keys(published).sort()).toEqual(ids);
  });

  it.each(ids)("%s: same planner fingerprint and actions", (id) => {
    const recording = onDisk(id);
    const bundled = published[id];
    expect(bundled, `${id} is missing from bundle.json`).toBeDefined();
    expect(bundled?.promptVersions["soc-response-planner"]).toBe(recording.promptVersions["soc-response-planner"]);
    expect(bundled?.planner.data?.actions).toEqual(recording.planner.data?.actions);
  });
});

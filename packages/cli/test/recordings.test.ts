import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Recording } from "@soc/core";
import { validRecording } from "../../core/test/fixtures";
import { guard, publishRecordings, record } from "../src/recordings";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "soc-recordings-")); });
afterEach(() => rmSync(dir, { recursive: true }));

const path = () => join(dir, "INC-1002", "recording.json");
const read = (): Recording => JSON.parse(readFileSync(path(), "utf8"));
const write = (recording: Recording) => writeFileSync(path(), JSON.stringify(recording));
const finish = () => write({ ...validRecording(), promptVersions: read().promptVersions });
const start = (force = false) => record("INC-1002", dir, { force });

it.each(["INC-1001", "INC-1002", "INC-1003", "INC-1004"])("record %s passes the guard with all AI parts pending", (id) => {
  const { issues, pending } = guard(record(id, dir, { force: false }));
  expect({ issues, pending }).toEqual({ issues: [], pending: ["triage", "investigator", "planner", "reporter"] });
});

it("record rejects unknown incidents", () => {
  for (const id of ["INC-9999", "../INC-1001"]) expect(() => record(id, dir, { force: false })).toThrow("Unknown incident");
});

it("record keeps AI output unless forced", () => {
  start();
  start(); // nothing to lose yet
  finish();
  expect(() => start()).toThrow("already contains AI output");
  expect(read().planner.data).not.toBeNull();
  start(true);
  expect(read().planner.data).toBeNull();
});

it("guard rejects a malformed recording and a changed input.json", () => {
  start();
  const input = join(dir, "INC-1002", "input.json");
  writeFileSync(input, readFileSync(input, "utf8").replace("Q3 plan", "Q4 plan"));
  expect(guard(join(dir, "INC-1002")).issues).toMatchObject([{ guardrail: "integrity", where: "input.json" }]);
  write({ ...read(), surprise: true } as Recording);
  expect(() => guard(join(dir, "INC-1002"))).toThrow("Invalid recording.json");
});

it("publish writes complete recordings and names the missing incidents", () => {
  start();
  finish();
  const out = join(dir, "out", "bundle.json");
  expect(publishRecordings(dir, out)).toEqual({ published: ["INC-1002"], missing: ["INC-1001", "INC-1003", "INC-1004"] });
  const bundle = JSON.parse(readFileSync(out, "utf8"));
  expect(bundle.recordings).toEqual({ "INC-1002": read() });
  expect(Object.keys(bundle.incidents)).toEqual(["INC-1002"]);
  expect(bundle.config.policyYaml).toContain("version: policy-v");
  expect(bundle.environment.users.length).toBeGreaterThan(0);
});

it("publish writes nothing if any recording is unfinished or fails a guardrail", () => {
  const out = join(dir, "out.json");
  expect(() => publishRecordings(join(dir, "none"), out)).toThrow("No recordings");
  start();
  expect(() => publishRecordings(dir, out)).toThrow("INC-1002: not finished");
  finish();
  const broken = read();
  broken.planner.data!.actions[0]!.evidence = [];
  write(broken);
  expect(() => publishRecordings(dir, out)).toThrow("INC-1002: 1 guardrail failure(s)");
  expect(existsSync(out)).toBe(false);
});

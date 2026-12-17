// The Worker's routes against a local, in-memory D1 (no network, nothing saved to disk).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { getPlatformProxy } from "wrangler";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { handle } from "../src/app";
import type { D1Database, Env } from "../src/d1";
import worker from "../src/index";

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
let proxy: Awaited<ReturnType<typeof getPlatformProxy<Env>>>;
let env: Env;
let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 1, 9, 0, clock++)).toISOString();

beforeAll(async () => {
  proxy = await getPlatformProxy<Env>({ configPath: file("../wrangler.jsonc"), persist: false, remoteBindings: false });
  env = { ...proxy.env, ALLOWED_ORIGINS: "https://example.test" };
  for (const statement of readFileSync(file("../migrations/0001_init.sql"), "utf8").replace(/--.*$/gm, "").split(";")) {
    if (statement.trim()) await env.soc_copilot.prepare(statement).run();
  }
}, 60_000);
afterAll(() => proxy?.dispose());

let session = "";
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const response = await handle(
    new Request(`https://api.example.test${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(session ? { "X-Session-Id": session } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
    { now, sleep: async () => {} },
  );
  const text = await response.text();
  const parsed = response.headers.get("Content-Type")?.includes("ndjson")
    ? text.trim().split("\n").map((line) => JSON.parse(line))
    : text && JSON.parse(text);
  return { status: response.status, body: parsed, headers: response.headers };
};
const decide = (id: string, body: Record<string, unknown>) => call("POST", `/api/actions/${id}/decision`, body);
const view = async (incident: string) => (await call("GET", `/api/incidents/${incident}`)).body;
const actionOf = async (incident: string, actionId: string) =>
  (await view(incident)).actions.find((a: { actionId: string }) => a.actionId === actionId);

beforeEach(async () => {
  session = "";
  const created = await call("POST", "/api/session");
  expect(created.status).toBe(201);
  session = created.body.sessionId;
});

describe("basics", () => {
  it("answers the health check", async () => {
    session = "";
    expect(await call("GET", "/api/health")).toMatchObject({ status: 200, body: { ok: true } });
  });

  it("starts each session at the default level with every incident open", async () => {
    const { body } = await call("GET", "/api/incidents");
    expect(body.incidents.map((i: { id: string }) => i.id)).toEqual(["INC-1001", "INC-1002", "INC-1003", "INC-1004"]);
    expect(body.incidents[0]).toMatchObject({ startHere: true, investigated: false, severity: "high" });
    expect((await call("GET", "/api/session")).body.level).toBe("balanced");
  });

  it("rejects unknown sessions, routes and bodies", async () => {
    expect((await call("GET", "/api/incidents", undefined, { "X-Session-Id": "nope" })).status).toBe(404);
    session = "";
    expect((await call("GET", "/api/incidents")).body.error).toContain("Missing X-Session-Id");
    const created = await call("POST", "/api/session");
    session = created.body.sessionId;
    expect((await call("GET", "/api/nothing")).status).toBe(404);
    expect((await call("GET", "/api/incidents/INC-9999")).status).toBe(404);
    expect((await call("POST", "/api/autonomy", { level: "reckless", role: "lead" })).status).toBe(400);
    expect((await decide("INC-1001.pa-1", { decision: "approve", role: "ceo" })).status).toBe(400);
  });

  it("keeps sessions apart", async () => {
    await call("POST", "/api/incidents/INC-1001/investigate?fast=1");
    const first = session;
    session = "";
    session = (await call("POST", "/api/session")).body.sessionId;
    expect((await view("INC-1001")).actions).toEqual([]);
    session = first;
    expect((await view("INC-1001")).actions).toHaveLength(4);
  });
});

describe("CORS", () => {
  const preflight = (origin: string, host = "https://api.example.test") =>
    handle(new Request(`${host}/api/session`, { method: "OPTIONS", headers: { Origin: origin } }), env);

  it("allows the configured origins and the Vite dev server only when running locally", async () => {
    expect((await preflight("https://example.test")).headers.get("Access-Control-Allow-Origin")).toBe("https://example.test");
    expect((await preflight("https://evil.test")).status).toBe(403);
    expect((await preflight("http://localhost:5173")).status).toBe(403);
    expect((await preflight("http://localhost:5173", "http://localhost:8787")).headers.get("Access-Control-Allow-Origin"))
      .toBe("http://localhost:5173");
    const { headers } = await call("GET", "/api/health", undefined, { Origin: "https://example.test" });
    expect(headers.get("Access-Control-Allow-Origin")).toBe("https://example.test");
  });
});

describe("investigate", () => {
  it("streams the agents in order and saves the gated plan once", async () => {
    const { body: lines, headers } = await call("POST", "/api/incidents/INC-1001/investigate?fast=1");
    expect(headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(lines.map((l: { type: string; result?: { agent: string } }) => l.result?.agent ?? l.type)).toEqual([
      "triage", "enrichment", "investigator", "planner", "policy", "executor", "done",
    ]);
    const done = lines.at(-1).incident;
    expect(done.actions.map((a: { actionId: string; status: string }) => `${a.actionId}:${a.status}`)).toEqual([
      "idp.revoke_sessions:executed", "idp.reset_credentials:executed", "mail.remove_inbox_rule:executed", "net.block_ip:pending",
    ]);
    // Executed actions show in the session's own systems
    expect(done.entities.users.find((u: { id: string }) => u.id === "noa.cohen").mfaDevices).toEqual([]);

    const audit = (await call("GET", "/api/audit?incident=INC-1001")).body.events;
    await call("POST", "/api/incidents/INC-1001/investigate?fast=1");
    expect((await call("GET", "/api/audit?incident=INC-1001")).body.events).toEqual(audit);
    expect(audit.map((e: { id: string }) => e.id)).toEqual(audit.map((_: unknown, i: number) => `ae-${i + 1}`));
  });

  it("waits between agents unless fast replay is asked for", async () => {
    const pauses: number[] = [];
    const response = await handle(
      new Request("https://api.example.test/api/incidents/INC-1004/investigate", { method: "POST", headers: { "X-Session-Id": session } }),
      env,
      { now, sleep: async (ms) => { pauses.push(ms); } },
    );
    await response.text();
    expect(pauses).toHaveLength(6);
    expect(pauses.every((ms) => ms >= 500 && ms <= 2000)).toBe(true);
  });
});

describe("decisions on the server", () => {
  it("needs both roles for the HR share and executes only then (INC-1003)", async () => {
    await call("POST", "/api/incidents/INC-1003/investigate?fast=1");
    const share = await actionOf("INC-1003", "fs.enable_readonly");
    expect(share.decision.gate).toBe("approve_two");
    expect((await decide(share.id, { decision: "approve", role: "analyst" })).body.action.status).toBe("pending");
    expect((await decide(share.id, { decision: "approve", role: "analyst" })).status).toBe(409);
    expect((await decide(share.id, { decision: "approve", role: "lead" })).body.action.status).toBe("executed");
  });

  it("requires the typed target for an irreversible action", async () => {
    await call("POST", "/api/incidents/INC-1002/investigate?fast=1");
    const kill = await actionOf("INC-1002", "edr.kill_process");
    expect(kill.confirmationTarget).toBe("4412");
    expect(await decide(kill.id, { decision: "approve", role: "analyst" })).toMatchObject({ status: 409, body: { error: 'Type "4412" to confirm' } });
    expect((await decide(kill.id, { decision: "approve", role: "analyst", typedConfirmation: "4412" })).body.action.status).toBe("executed");
    expect((await call("POST", `/api/actions/${kill.id}/undo`, { role: "lead" })).status).toBe(409);
  });

  it("ignores a client that claims a gate or a status", async () => {
    await call("POST", "/api/incidents/INC-1003/investigate?fast=1");
    const share = await actionOf("INC-1003", "fs.enable_readonly");
    expect((await decide(share.id, { decision: "approve", role: "analyst", gate: "auto" })).status).toBe(400);
    expect((await actionOf("INC-1003", "fs.enable_readonly")).status).toBe("pending");
  });

  it("rejects with a reason, re-gates a modification and undoes", async () => {
    await call("POST", "/api/incidents/INC-1003/investigate?fast=1");
    const isolate = await actionOf("INC-1003", "edr.isolate_host");
    const modified = await decide(isolate.id, { decision: "modify", role: "analyst", params: { host_id: "FS-01" } });
    expect(modified.body.action.decision.gate).toBe("approve_two");
    expect(modified.body.events.map((e: { type: string }) => e.type)).toEqual(["modified", "gated"]);
    expect((await decide(isolate.id, { decision: "reject", role: "lead", reason: "" })).status).toBe(409);
    expect((await decide(isolate.id, { decision: "reject", role: "lead", reason: "Would stop every share" })).body.action.status).toBe("rejected");

    const revoke = await actionOf("INC-1003", "idp.revoke_sessions");
    expect(revoke).toMatchObject({ status: "executed", canUndo: true });
    const undone = await call("POST", `/api/actions/${revoke.id}/undo`, { role: "analyst" });
    expect(undone.body.events[0].detail).toContain("sign in again");
  });

  it("switching to Aggressive runs the newly automatic actions and reports the change", async () => {
    await call("POST", "/api/incidents/INC-1003/investigate?fast=1");
    const { body } = await call("POST", "/api/autonomy", { level: "aggressive", role: "lead" });
    expect(body).toMatchObject({ level: "aggressive", changes: { executedAutomatically: 2, needApproval: 1, needTwoApprovals: 1 } });
    expect((await actionOf("INC-1003", "edr.isolate_host")).status).toBe("executed");
    expect((await actionOf("INC-1003", "idp.disable_account")).status).toBe("executed");
    expect((await actionOf("INC-1003", "edr.kill_process")).decision.firedRules).toContain("H1");
    const audit = (await call("GET", "/api/audit")).body.events;
    expect(audit.find((e: { type: string }) => e.type === "autonomy_changed")).toMatchObject({ incidentId: "*", actor: "lead" });
  });
});

describe("entities and the report", () => {
  it("shows executed actions in the entities' system state, and their undo", async () => {
    const before = (await view("INC-1001")).systemState;
    expect(before.users.find((u: { id: string }) => u.id === "noa.cohen")).toMatchObject({ activeSessions: 2, credentialsReset: false });
    await call("POST", "/api/incidents/INC-1001/investigate?fast=1");
    const after = (await view("INC-1001")).systemState;
    const noa = after.users.find((u: { id: string }) => u.id === "noa.cohen");
    expect(noa).toMatchObject({ activeSessions: 0, credentialsReset: true, mfaDevices: 0 });
    expect(noa.mailRules.find((r: { id: string }) => r.id === "rule-3107")).toMatchObject({ removed: true });
    const rule = await actionOf("INC-1001", "mail.remove_inbox_rule");
    await call("POST", `/api/actions/${rule.id}/undo`, { role: "analyst" });
    const restored = (await view("INC-1001")).systemState.users.find((u: { id: string }) => u.id === "noa.cohen");
    expect(restored.mailRules.find((r: { id: string }) => r.id === "rule-3107")).toMatchObject({ removed: false });
  });

  it("closes an incident with a report filled from the audit log, after which it takes no decisions", async () => {
    expect((await call("POST", "/api/incidents/INC-1001/close", { role: "analyst" })).status).toBe(409);
    await call("POST", "/api/incidents/INC-1001/investigate?fast=1");
    const block = await actionOf("INC-1001", "net.block_ip");
    await decide(block.id, { decision: "approve", role: "analyst" });
    const closed = await call("POST", "/api/incidents/INC-1001/close", { role: "lead" });
    expect(closed.status).toBe(200);
    expect(closed.body.events.map((e: { type: string }) => e.type)).toEqual(["closed"]);
    const { incident } = closed.body;
    expect(incident).toMatchObject({ closed: true, reportReady: true });
    expect(incident.reportTemplate).toContain("{{actions_taken}}");
    expect(incident.case.report.values.actions_taken).toContain("Approved by the analyst");
    expect(incident.case.report.markdown).not.toContain("{{");
    expect((await call("POST", "/api/incidents/INC-1001/close", { role: "lead" })).status).toBe(409);
    const undo = await call("POST", `/api/actions/${block.id}/undo`, { role: "analyst" });
    expect(undo.status).toBe(409);
  });
});

describe("storage", () => {
  it("never loses an update to a concurrent request", async () => {
    await call("POST", "/api/incidents/INC-1004/investigate?fast=1");
    await call("POST", "/api/incidents/INC-1003/investigate?fast=1");
    const close = await actionOf("INC-1004", "case.close_false_positive");
    const share = await actionOf("INC-1003", "fs.enable_readonly");
    await Promise.all([
      decide(close.id, { decision: "approve", role: "analyst" }),
      decide(share.id, { decision: "approve", role: "lead" }),
      call("POST", "/api/autonomy", { level: "advisory", role: "lead" }),
    ]);
    const events = (await call("GET", "/api/audit")).body.events;
    expect(events.map((e: { id: string }) => e.id)).toEqual(events.map((_: unknown, i: number) => `ae-${i + 1}`));
    expect((await actionOf("INC-1004", "case.close_false_positive")).status).toBe("executed");
    expect((await actionOf("INC-1003", "fs.enable_readonly")).approvals).toHaveLength(1);
    expect((await call("GET", "/api/session")).body.level).toBe("advisory");
  });

  it("the daily cleanup deletes sessions older than 24 hours with their audit log", async () => {
    const db: D1Database = env.soc_copilot;
    await call("POST", "/api/incidents/INC-1001/investigate?fast=1");
    await db.prepare("UPDATE sessions SET created_at = '2000-01-01T00:00:00Z' WHERE id = ?").bind(session).run();
    await worker.scheduled(null, env);
    expect((await call("GET", "/api/incidents")).status).toBe(404);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE session_id = ?").bind(session).first()).toEqual({ n: 0 });
  });
});

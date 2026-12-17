import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The web client keeps its session id in localStorage and talks to the Worker with fetch.
// Both are stubbed here: no network (CLAUDE.md rule 9).

const SESSION_KEY = "soc-copilot.session";
type Call = { method: string; path: string; sessionHeader: string | null };

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let storage: Storage;
let calls: Call[];

function stubFetch(respond: (call: Call, index: number) => Response) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const call = { method: init.method ?? "GET", path: new URL(url).pathname, sessionHeader: headers.get("X-Session-Id") };
    calls.push(call);
    return respond(call, calls.length - 1);
  });
}

const loadApi = () => import("../src/api");

beforeEach(() => {
  vi.resetModules(); // the session id is module state, read from localStorage on import
  storage = memoryStorage();
  calls = [];
  vi.stubGlobal("localStorage", storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("web api client sessions", () => {
  it("creates a session first on a first visit (empty localStorage), then loads it", async () => {
    stubFetch((call) => {
      if (call.method === "POST" && call.path === "/api/session") return json(200, { sessionId: "s-new", level: "advisory" });
      if (call.method === "GET" && call.path === "/api/session") {
        if (!call.sessionHeader) return json(400, { error: "Missing X-Session-Id header" });
        return json(200, { sessionId: call.sessionHeader, level: "advisory", incidents: [] });
      }
      return json(500, { error: "unexpected" });
    });
    const { api } = await loadApi();

    const session = await api.session();

    expect(session).toEqual({ sessionId: "s-new", level: "advisory", incidents: [] });
    expect(calls).toEqual([
      { method: "POST", path: "/api/session", sessionHeader: null },
      { method: "GET", path: "/api/session", sessionHeader: "s-new" },
    ]);
    expect(storage.getItem(SESSION_KEY)).toBe("s-new");
  });

  it("treats 400 Missing X-Session-Id header like an expired session: new session, retry once", async () => {
    storage.setItem(SESSION_KEY, "s-old");
    stubFetch((call, index) => {
      if (call.method === "POST" && call.path === "/api/session") return json(200, { sessionId: "s-new", level: "advisory" });
      if (index === 0) return json(400, { error: "Missing X-Session-Id header" });
      return json(200, { sessionId: call.sessionHeader, level: "advisory", incidents: [] });
    });
    const { api } = await loadApi();

    const session = await api.session();

    expect(session.sessionId).toBe("s-new");
    expect(calls.map((c) => `${c.method} ${c.path} ${c.sessionHeader}`)).toEqual([
      "GET /api/session s-old",
      "POST /api/session null",
      "GET /api/session s-new",
    ]);
  });

  it("retries only once, then reports the error", async () => {
    storage.setItem(SESSION_KEY, "s-old");
    stubFetch((call) =>
      call.method === "POST" ? json(200, { sessionId: "s-new", level: "advisory" }) : json(400, { error: "Missing X-Session-Id header" }),
    );
    const { api, ApiError } = await loadApi();

    await expect(api.session()).rejects.toBeInstanceOf(ApiError);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2);
  });

  it("still recovers from an expired session (404 Session not found)", async () => {
    storage.setItem(SESSION_KEY, "s-expired");
    stubFetch((call) => {
      if (call.method === "POST") return json(200, { sessionId: "s-new", level: "advisory" });
      if (call.sessionHeader === "s-expired") return json(404, { error: "Session not found or expired" });
      return json(200, { incidents: [] });
    });
    const { api } = await loadApi();

    await expect(api.incidents()).resolves.toEqual({ incidents: [] });
    expect(storage.getItem(SESSION_KEY)).toBe("s-new");
  });
});

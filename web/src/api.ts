// Talks to the Worker. The browser only asks; the Worker decides gates and executes (CLAUDE.md rule 1).
import type { ActionView, AgentResult, AuditEvent, AutonomyChange, IncidentSummary, IncidentView, Level, Role } from "./types";

export const API_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:8787").replace(/\/$/, "");
const SESSION_KEY = "soc-copilot.session";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

let sessionId: string | null = localStorage.getItem(SESSION_KEY);

async function request<T>(method: "GET" | "POST", path: string, body?: unknown, retry = true): Promise<Response> {
  // Only creating a session goes without one; everything else (GET /api/session included) needs the header.
  const createsSession = method === "POST" && path === "/api/session";
  if (!sessionId && !createsSession) await newSession();
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(sessionId ? { "X-Session-Id": sessionId } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, `Can't reach the server at ${API_URL}.`);
  }
  // Sessions expire after 24 hours, and a missing header means we never had one:
  // either way, start a fresh session once, transparently.
  if ((response.status === 404 || response.status === 400) && retry && !createsSession) {
    const text = await response.clone().text();
    const sessionLost =
      (response.status === 404 && text.includes("Session not found")) ||
      (response.status === 400 && text.includes("Missing X-Session-Id header"));
    if (sessionLost) {
      await newSession();
      return request<T>(method, path, body, false);
    }
  }
  if (!response.ok) {
    const message = await response.json().then((b: { error?: string }) => b.error).catch(() => undefined);
    throw new ApiError(response.status, message ?? `Request failed (${response.status})`);
  }
  return response;
}

const call = async <T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> =>
  (await request<T>(method, path, body)).json() as Promise<T>;

export async function newSession(): Promise<{ sessionId: string; level: Level }> {
  sessionId = null;
  const created = await call<{ sessionId: string; level: Level }>("POST", "/api/session");
  sessionId = created.sessionId;
  localStorage.setItem(SESSION_KEY, created.sessionId);
  return created;
}

export const api = {
  session: () => call<{ sessionId: string; level: Level; incidents: IncidentSummary[] }>("GET", "/api/session"),
  incidents: () => call<{ incidents: IncidentSummary[] }>("GET", "/api/incidents"),
  incident: (id: string) => call<IncidentView>("GET", `/api/incidents/${id}`),
  audit: (incident?: string) => call<{ events: AuditEvent[] }>("GET", `/api/audit${incident ? `?incident=${incident}` : ""}`),
  autonomy: (level: Level, role: Role) => call<AutonomyChange>("POST", "/api/autonomy", { level, role }),
  approve: (id: string, role: Role, typedConfirmation?: string) =>
    call<{ action: ActionView; events: AuditEvent[] }>("POST", `/api/actions/${id}/decision`, { decision: "approve", role, typedConfirmation }),
  reject: (id: string, role: Role, reason: string) =>
    call<{ action: ActionView; events: AuditEvent[] }>("POST", `/api/actions/${id}/decision`, { decision: "reject", role, reason }),
  modify: (id: string, role: Role, params: Record<string, string>) =>
    call<{ action: ActionView; events: AuditEvent[] }>("POST", `/api/actions/${id}/decision`, { decision: "modify", role, params }),
  undo: (id: string, role: Role) => call<{ action: ActionView; events: AuditEvent[] }>("POST", `/api/actions/${id}/undo`, { role }),
  close: (id: string, role: Role) => call<{ incident: IncidentView; events: AuditEvent[] }>("POST", `/api/incidents/${id}/close`, { role }),

  /** Replays the recorded agents as a stream: one callback per agent result, then the final incident view. */
  async investigate(id: string, onAgent: (result: AgentResult<unknown>) => void): Promise<IncidentView> {
    const response = await request("POST", `/api/incidents/${id}/investigate`);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      buffer += value ?? "";
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines.filter((l) => l.trim())) {
        const message = JSON.parse(line) as { type: "agent"; result: AgentResult<unknown> } | { type: "done"; incident: IncidentView };
        if (message.type === "agent") onAgent(message.result);
        else return message.incident;
      }
      if (done) throw new ApiError(500, "The investigation stream ended early");
    }
  },
};

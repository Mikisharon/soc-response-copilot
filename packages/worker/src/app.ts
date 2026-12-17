// HTTP API (PRD §8). Every route that changes state is POST. Gates are computed here, never by the client.
import {
  approve, closeIncident, createSession, SIMULATED_AGENT_MS, investigate, modify, reject, setAutonomy, undoAction, type AgentResult, type Outcome,
  type SessionState,
} from "@soc/core";
import { z } from "zod";
import { data } from "./bundle";
import type { Env } from "./d1";
import { ConflictError, Store } from "./store";
import { actionView, incidentSummary, incidentView } from "./views";

export interface Options {
  now?: () => string;
  /** Pause between streamed agent results. Tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
}

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const DEV_ORIGIN = "http://localhost:5173";
const SESSION_HEADER = "X-Session-Id";
const AGENT_DELAY_MS: Record<string, number> = SIMULATED_AGENT_MS;

const role = z.enum(["analyst", "lead"]);
const text = (max: number) => z.string().max(max);
const decisionBody = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("approve"), role, typedConfirmation: text(200).nullish() }),
  z.strictObject({ decision: z.literal("reject"), role, reason: text(500) }),
  z.strictObject({ decision: z.literal("modify"), role, params: z.record(text(50), text(200)) }),
]);
const undoBody = z.strictObject({ role });
const autonomyBody = z.strictObject({ level: z.enum(["advisory", "balanced", "aggressive"]), role });
const closeBody = z.strictObject({ role });

export async function handle(request: Request, env: Env, options: Options = {}): Promise<Response> {
  const now = options.now ?? (() => new Date().toISOString());
  const cors = corsHeaders(request, env);
  if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors ?? {} });
  try {
    const response = await route(request, env, now, options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))));
    for (const [key, value] of Object.entries(cors ?? {})) response.headers.set(key, value);
    return response;
  } catch (error) {
    const status = error instanceof HttpError ? error.status : error instanceof ConflictError ? 409 : 500;
    const message = status === 500 ? "Internal error" : (error as Error).message;
    if (status === 500) console.error(error);
    return json({ error: message }, status, cors ?? {});
  }
}

function corsHeaders(request: Request, env: Env): Record<string, string> | null {
  const origin = request.headers.get("Origin");
  if (!origin) return {}; // not a browser cross-origin request
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  const local = ["localhost", "127.0.0.1"].includes(new URL(request.url).hostname); // wrangler dev
  if (!allowed.includes(origin) && !(local && origin === DEV_ORIGIN)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": `Content-Type, ${SESSION_HEADER}`,
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) throw new HttpError(400, `Invalid request: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

async function route(request: Request, env: Env, now: () => string, sleep: Options["sleep"] & {}): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const method = request.method;
  const store = new Store(env.soc_copilot);
  const { ctx, recordings, environment } = data();

  if (method === "GET" && pathname === "/api/health") return json({ ok: true });

  if (method === "POST" && pathname === "/api/session") {
    const state = createSession(crypto.randomUUID(), structuredClone(environment), ctx);
    await store.create(state, now());
    return json({ sessionId: state.sessionId, level: state.level }, 201);
  }

  // Everything else belongs to a session.
  const sessionId = request.headers.get(SESSION_HEADER);
  if (!sessionId) throw new HttpError(400, `Missing ${SESSION_HEADER} header`);
  const loaded = await store.load(sessionId);
  if (!loaded) throw new HttpError(404, "Session not found or expired");
  const { state } = loaded;

  /** Applies one executor call; retries on a concurrent save so a double click can't lose an update. */
  const mutate = async (change: (s: SessionState) => Outcome): Promise<Outcome> => {
    let current = loaded;
    for (let attempt = 0; ; attempt++) {
      const outcome = change(current.state);
      if (outcome.refused) throw new HttpError(409, outcome.refused);
      if (outcome.events.length === 0 && outcome.state === current.state) return outcome;
      try {
        await store.save(outcome.state, current.version, outcome.events, now());
        return outcome;
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt === 2) throw error;
        current = (await store.load(sessionId))!;
      }
    }
  };

  if (method === "GET" && pathname === "/api/session") {
    return json({ sessionId, level: state.level, incidents: Object.keys(ctx.incidents).map((id) => incidentSummary(state, id)) });
  }
  if (method === "GET" && pathname === "/api/incidents") {
    return json({ incidents: Object.keys(ctx.incidents).map((id) => incidentSummary(state, id)) });
  }
  if (method === "GET" && pathname === "/api/audit") {
    return json({ events: await store.audit(sessionId, searchParams.get("incident") ?? undefined) });
  }
  if (method === "POST" && pathname === "/api/autonomy") {
    const body = await readBody(request, autonomyBody);
    const outcome = await mutate((s) => setAutonomy(s, ctx, body.level, body.role, now()));
    const ranNow = outcome.events.filter((e) => e.type === "executed" && !e.detail.startsWith("failed")).length;
    const pending = outcome.state.actions.filter((a) => a.status === "pending");
    return json({
      level: outcome.state.level,
      events: outcome.events,
      // For the "what changed" banner
      changes: {
        executedAutomatically: ranNow,
        needApproval: pending.filter((a) => a.decision.gate === "approve").length,
        needTwoApprovals: pending.filter((a) => a.decision.gate === "approve_two").length,
      },
    });
  }

  const incident = /^\/api\/incidents\/([\w-]+)(\/investigate|\/close)?$/.exec(pathname);
  if (incident) {
    const incidentId = incident[1]!;
    if (!ctx.incidents[incidentId] || !recordings[incidentId]) throw new HttpError(404, `Unknown incident ${incidentId}`);
    if (method === "GET" && !incident[2]) return json(incidentView(state, incidentId));
    if (method === "POST" && incident[2] === "/close") {
      const body = await readBody(request, closeBody);
      const events = await store.audit(sessionId, incidentId);
      const template = recordings[incidentId]!.reporterTemplate;
      const outcome = await mutate((s) => closeIncident(s, ctx, incidentId, body.role, template, events, now()));
      return json({ incident: incidentView(outcome.state, incidentId), events: outcome.events });
    }
    if (method === "POST" && incident[2] === "/investigate") {
      const outcome = await mutate((s) => investigate(s, ctx, incidentId, recordings[incidentId]!.planner.data ?? { actions: [], notDoing: [] }, now()));
      return replay(outcome.state, incidentId, searchParams.get("fast") === "1" ? async () => {} : sleep);
    }
  }

  const action = /^\/api\/actions\/([\w.-]+)\/(decision|undo)$/.exec(pathname);
  if (action && method === "POST") {
    const actionId = action[1]!;
    const outcome =
      action[2] === "undo"
        ? await readBody(request, undoBody).then((b) => mutate((s) => undoAction(s, ctx, actionId, b.role, now())))
        : await readBody(request, decisionBody).then((b) =>
            mutate((s) =>
              b.decision === "approve"
                ? approve(s, ctx, actionId, b.role, b.typedConfirmation ?? null, now())
                : b.decision === "reject"
                  ? reject(s, ctx, actionId, b.role, b.reason, now())
                  : modify(s, ctx, actionId, b.role, b.params, now()),
            ),
          );
    const record = outcome.state.actions.find((a) => a.id === actionId)!;
    return json({ action: actionView(record), events: outcome.events });
  }

  throw new HttpError(404, `No route for ${method} ${pathname}`);
}

/** Streams the recorded agent results one by one (NDJSON), with realistic pauses. The state is already saved. */
function replay(state: SessionState, incidentId: string, sleep: (ms: number) => Promise<void>): Response {
  const recording = data().recordings[incidentId]!;
  const actions = state.actions.filter((a) => a.incidentId === incidentId);
  const code = (agent: AgentResult<unknown>["agent"], payload: unknown): AgentResult<unknown> => ({
    agent, status: "ok", durationMs: AGENT_DELAY_MS[agent] ?? 500, data: payload, warnings: [], aiGenerated: false,
  });
  const steps: AgentResult<unknown>[] = [
    recording.triage,
    recording.enrichment,
    recording.investigator,
    recording.planner,
    code("policy", actions.map((a) => a.decision)),
    code("executor", actions.filter((a) => a.status === "executed").map(actionView)),
  ];
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const step of steps) {
        await sleep(AGENT_DELAY_MS[step.agent] ?? 500);
        controller.enqueue(encoder.encode(`${JSON.stringify({ type: "agent", result: step })}\n`));
      }
      controller.enqueue(encoder.encode(`${JSON.stringify({ type: "done", incident: incidentView(state, incidentId) })}\n`));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}

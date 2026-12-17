import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { AgentLanes, AGENTS, type LaneState } from "../components/AgentLanes";
import { AiLabel, CodeLabel, Panel, SeverityBadge } from "../components/bits";
import { Dialog } from "../components/Dialog";
import { Entities } from "../components/Entities";
import { ResponsePlan } from "../components/ResponsePlan";
import { Timeline } from "../components/Timeline";
import { utcDateTime } from "../format";
import { href } from "../router";
import { useApp } from "../state";
import type { AgentName, IncidentView } from "../types";

type Lanes = Record<AgentName, LaneState>;
const allLanes = (state: LaneState): Lanes => Object.fromEntries(AGENTS.map((a) => [a.name, state])) as Lanes;

export function IncidentPage({ id }: { id: string }) {
  const { revision, bump, role, setError } = useApp();
  const [incident, setIncident] = useState<IncidentView | null>(null);
  const [lanes, setLanes] = useState<Lanes>(allLanes("waiting"));
  const [notes, setNotes] = useState<Partial<Record<AgentName, string>>>({});
  const [replaying, setReplaying] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const started = useRef<string | null>(null);

  const finishedLanes = (view: IncidentView): Lanes => ({ ...allLanes("done"), reporter: view.reportReady ? "done" : "waiting" });

  const replay = useCallback(async () => {
    setReplaying(true);
    setLanes({ ...allLanes("waiting"), triage: "running" });
    try {
      const view = await api.investigate(id, (result) => {
        const index = AGENTS.findIndex((a) => a.name === result.agent);
        setNotes((n) => ({ ...n, [result.agent]: noteFor(result.agent, result.data) }));
        setLanes((current) => {
          const next = { ...current, [result.agent]: "done" as LaneState };
          const following = AGENTS[index + 1];
          if (following && following.name !== "reporter") next[following.name] = "running";
          return next;
        });
      });
      setIncident(view);
      setLanes(finishedLanes(view));
      bump();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setReplaying(false);
    }
  }, [id, bump, setError]);

  // Opening an incident for the first time starts the investigation, so the visitor watches the agents work.
  useEffect(() => {
    let cancelled = false;
    api.incident(id).then((view) => {
      if (cancelled) return;
      setIncident(view);
      if (view.investigated) {
        if (started.current !== id) {
          setLanes(finishedLanes(view));
          setNotes(notesFromView(view));
        }
      } else if (started.current !== id) {
        started.current = id;
        void replay();
      }
    }).catch((error: Error) => setError(error.message));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, revision]);

  const refresh = useCallback(() => {
    api.incident(id).then(setIncident).catch((e: Error) => setError(e.message));
    bump();
  }, [id, bump, setError]);

  if (!incident) return <div className="loading">Loading {id}…</div>;
  const triage = incident.analysis?.triage.data ?? null;
  const investigation = incident.analysis?.investigator.data ?? null;
  const planner = incident.analysis?.planner.data ?? null;
  const showAnalysis = incident.investigated && !replaying;
  const closedFinal = incident.case.closedAt != null;
  const pending = incident.actions.filter((a) => a.status === "pending");

  return (
    <div className="incident">
      <header className="incident-head band">
        <p className="crumbs"><a href={href.queue}>Incident queue</a> / {incident.id}</p>
        <div className="incident-title">
          <span className="numeral">{incident.id.replace("INC-", "")}</span>
          <div>
            <h1>{incident.title}</h1>
            <p className="meta">
              <SeverityBadge severity={incident.severity} />
              <span>Opened {utcDateTime(incident.createdAt)}</span>
              <span>{incident.alerts.length} alert{incident.alerts.length === 1 ? "" : "s"}: {incident.alerts.map((a) => a.rule.replaceAll("_", " ")).join(", ")}</span>
              {closedFinal ? <span className="status-closed">Closed</span> : incident.closedAsFalsePositive ? <span className="status-closed">Closed as false positive</span> : null}
            </p>
          </div>
          <div className="incident-actions">
            {closedFinal ? (
              <a className="button primary" href={href.report(incident.id)}>Read the report</a>
            ) : (
              <button type="button" className="primary" disabled={!showAnalysis} onClick={() => setClosing(true)}>Close incident</button>
            )}
            <a className="button quiet" href={href.audit(incident.id)}>Audit log</a>
          </div>
        </div>
        <AgentLanes states={lanes} notes={notes} />
      </header>

      {showAnalysis && triage && investigation && (
        <section className="band summary">
          <div className="summary-main">
            <div className="label-row"><h2>Triage</h2><AiLabel /></div>
            <p className="summary-text">{triage.summary}</p>
            <p className="muted">
              Category: {triage.category.replaceAll("_", " ")} · Rules said <strong>{triage.ruleSeverity}</strong>, final <strong>{triage.severity}</strong>.{" "}
              {triage.severityReason}
            </p>
          </div>
          <div className="summary-side">
            <div className="label-row"><h2>Verdict</h2><AiLabel /></div>
            <p className={`verdict verdict-${investigation.verdict}`}>{investigation.verdict.replaceAll("_", " ")}</p>
            <ul className="hypotheses">
              {investigation.hypotheses.map((h, i) => (
                <li key={i}><span className={`likelihood l-${h.likelihood}`}>{h.likelihood}</span> {h.text}</li>
              ))}
            </ul>
            {investigation.injectionFlags.length > 0 && (
              <div className="injection" role="note">
                <div className="label-row"><strong>Prompt injection detected and ignored</strong><CodeLabel what="GR5" /></div>
                {investigation.injectionFlags.map((f) => (
                  <p key={`${f.evidence}.${f.field}`}>
                    <button type="button" className="chip" onClick={() => setFocus(f.evidence)}>{f.evidence}</button> {f.field}: <q>{f.excerpt}</q>
                  </p>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      <div className="band workspace">
        {showAnalysis ? (
          <ResponsePlan actions={incident.actions} planner={planner} closed={closedFinal} onChanged={refresh} onEvidence={setFocus} />
        ) : (
          <Panel title="Response plan"><p className="empty">{replaying ? "Waiting for the planner and the policy gate…" : "Not investigated yet."}</p></Panel>
        )}
        <div className="two-col">
          <Timeline investigation={showAnalysis ? investigation : null} events={incident.events} focus={focus} onFocus={setFocus} />
          <Entities incident={incident} />
        </div>
      </div>

      {closing && (
        <Dialog title={`Close ${incident.id}`} onClose={() => setClosing(false)}>
          <p>Closing writes the report from the audit log and makes the case final: no more approvals or undo.</p>
          {pending.length > 0 && (
            <p className="warning">{pending.length} action{pending.length === 1 ? " is" : "s are"} still waiting for a decision and will not run:{" "}
              {pending.map((a) => a.label).join(", ")}.</p>
          )}
          <div className="buttons">
            <button type="button" className="primary" onClick={async () => {
              try {
                await api.close(incident.id, role);
                bump();
                location.hash = href.report(incident.id);
              } catch (error) {
                setError((error as Error).message);
                setClosing(false);
              }
            }}>Close and write the report</button>
            <button type="button" onClick={() => setClosing(false)}>Cancel</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function noteFor(agent: AgentName, data: unknown): string | undefined {
  const d = data as Record<string, unknown> | null;
  if (!d) return undefined;
  switch (agent) {
    case "triage": return `${String(d.category).replaceAll("_", " ")} · ${String(d.severity)}`;
    case "enrichment": return `${(d.users as unknown[]).length} users · ${(d.hosts as unknown[]).length} hosts · ${(d.ips as unknown[]).length} IPs`;
    case "investigator": return `${(d.timeline as unknown[]).length} events · ${String(d.verdict).replaceAll("_", " ")}`;
    case "planner": return `${(d.actions as unknown[]).length} actions proposed`;
    case "policy": {
      const gates = (data as { gate: string }[]).map((g) => g.gate);
      return `${gates.filter((g) => g === "auto").length} automatic · ${gates.filter((g) => g !== "auto").length} for humans`;
    }
    case "executor": return `${(data as unknown[]).length} ran automatically`;
    default: return undefined;
  }
}

function notesFromView(view: IncidentView): Partial<Record<AgentName, string>> {
  if (!view.analysis) return {};
  const auto = view.actions.filter((a) => a.decision.gate === "auto").length;
  return {
    triage: noteFor("triage", view.analysis.triage.data),
    enrichment: noteFor("enrichment", view.entities),
    investigator: noteFor("investigator", view.analysis.investigator.data),
    planner: noteFor("planner", view.analysis.planner.data),
    policy: `${auto} automatic · ${view.actions.length - auto} for humans`,
    executor: `${view.actions.filter((a) => a.status === "executed").length} executed so far`,
    reporter: view.reportReady ? "Report written" : undefined,
  };
}

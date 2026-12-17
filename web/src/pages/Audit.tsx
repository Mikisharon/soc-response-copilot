import { useEffect, useState } from "react";
import { api } from "../api";
import { Empty } from "../components/bits";
import { actorName, utcDateTime } from "../format";
import { href } from "../router";
import { useApp } from "../state";
import type { ActionView, AuditEvent } from "../types";

const TYPE_TEXT: Record<AuditEvent["type"], string> = {
  proposed: "Proposed", gated: "Gated", approved: "Approved", rejected: "Rejected", modified: "Modified", executed: "Executed",
  undone: "Undone", autonomy_changed: "Autonomy changed", closed: "Closed",
};

export function AuditPage({ incident }: { incident: string | null }) {
  const { revision, role, bump, setError } = useApp();
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [actions, setActions] = useState<Map<string, ActionView>>(new Map());
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [incidents, setIncidents] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [audit, list] = await Promise.all([api.audit(incident ?? undefined), api.incidents()]);
      const views = await Promise.all(list.incidents.filter((i) => i.investigated).map((i) => api.incident(i.id)));
      if (cancelled) return;
      setEvents(audit.events);
      setIncidents(list.incidents.map((i) => i.id));
      setActions(new Map(views.flatMap((v) => v.actions.map((a): [string, ActionView] => [a.id, a]))));
      setClosed(new Set(views.filter((v) => v.case.closedAt != null).map((v) => v.id)));
    })().catch((e: Error) => setError(e.message));
    return () => { cancelled = true; };
  }, [incident, revision, setError]);

  const undo = async (id: string) => {
    setBusy(id);
    try {
      await api.undo(id, role);
      bump();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const shown = [...(events ?? [])].reverse();
  return (
    <div className="band audit">
      <header className="page-head">
        <h1>Audit log</h1>
        <p className="lede">Every state change in this session, newest first: who did it, what changed, and why. Written by the server; the browser cannot edit it.</p>
        <nav className="filters" aria-label="Filter by incident">
          <a href={href.audit()} aria-current={!incident ? "page" : undefined}>All</a>
          {incidents.map((id) => <a key={id} href={href.audit(id)} aria-current={incident === id ? "page" : undefined}>{id}</a>)}
        </nav>
      </header>
      {!events ? <div className="loading">Loading…</div> : shown.length === 0 ? (
        <Empty>Nothing has happened yet. Open an incident from the <a href={href.queue}>queue</a>.</Empty>
      ) : (
        <div className="scroll">
          <table className="audit-table stack">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Incident</th><th>Why</th><th></th></tr></thead>
            <tbody>
              {shown.map((e) => {
                const action = e.proposedActionId ? actions.get(e.proposedActionId) : undefined;
                const undoable = e.type === "executed" && !e.detail.startsWith("failed") && action?.canUndo && !closed.has(action.incidentId);
                return (
                  <tr key={e.id} className={`audit-${e.type} actor-${e.actor}`}>
                    <td className="nowrap">{utcDateTime(e.time)}</td>
                    <td className="nowrap"><span className={`actor actor-${e.actor}`}>{actorName(e.actor, e.detail)}</span></td>
                    <td><span className="event-type">{TYPE_TEXT[e.type]}</span> {e.detail.replace(/ by AI \(policy: \w+\)$/, "")}</td>
                    <td className="nowrap">{e.incidentId === "*" ? "All" : <a href={href.incident(e.incidentId)}>{e.incidentId}</a>}</td>
                    <td className="why">{e.reason ?? ""}</td>
                    <td>
                      {undoable && <button type="button" className="quiet small" disabled={busy !== null} onClick={() => undo(action!.id)}>Undo</button>}
                      {e.type === "executed" && action?.reversibility === "irreversible" && <span className="muted small">No undo</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

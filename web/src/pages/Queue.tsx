import { useEffect, useState } from "react";
import { api } from "../api";
import { SeverityBadge } from "../components/bits";
import { utcDateTime } from "../format";
import { href } from "../router";
import { useApp } from "../state";
import type { IncidentSummary, Severity } from "../types";

/** The incidents' clock is fixed (data/environment.json), so age is shown against the newest incident, not today. */
function age(createdAt: string, newest: string): string {
  const minutes = Math.round((Date.parse(newest) - Date.parse(createdAt)) / 60000);
  if (minutes < 1) return "Newest";
  if (minutes < 60) return `${minutes} min earlier`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h earlier` : `${Math.floor(hours / 24)} d earlier`;
}

/** What the analyst decides first: the Start-here incident, then by severity. Unknown severity goes last. */
const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const rank = (i: IncidentSummary) => (i.severity ? SEVERITY_RANK[i.severity] : 4);
const byPriority = (a: IncidentSummary, b: IncidentSummary) => Number(b.startHere) - Number(a.startHere) || rank(a) - rank(b);

export function QueuePage() {
  const { revision, setError } = useApp();
  const [incidents, setIncidents] = useState<IncidentSummary[] | null>(null);
  useEffect(() => {
    api.incidents().then((r) => setIncidents(r.incidents)).catch((e: Error) => setError(e.message));
  }, [revision, setError]);

  const newest = incidents?.map((i) => i.createdAt).sort().at(-1) ?? "";
  return (
    <div className="band queue">
      <header className="page-head">
        <h1>Incident queue</h1>
        <p className="lede">
          You are the analyst on duty at Northwind Labs, a fictional company. Open an incident to watch the agents investigate it,
          then decide which proposed actions run. The policy on the server decides who must approve each one.
        </p>
      </header>
      {!incidents ? (
        <div className="loading">Loading incidents…</div>
      ) : (
        <ol className="queue-list">
          {[...incidents].sort(byPriority).map((incident) => (
            <li key={incident.id} className={`queue-item sev-edge-${incident.severity ?? "unknown"} ${incident.startHere ? "start-here" : ""}`}>
              <a href={href.incident(incident.id)}>
                <span className="queue-body">
                  {incident.startHere && <span className="start-tag">Start here</span>}
                  <span className="incident-id">{incident.id}</span>
                  <span className="queue-title">{incident.title}</span>
                  <span className="queue-meta">
                    <SeverityBadge severity={incident.severity} />
                    <span>{utcDateTime(incident.createdAt)}</span>
                    <span className="muted">{age(incident.createdAt, newest)}</span>
                  </span>
                </span>
                <Status incident={incident} />
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Only "awaiting approval" asks something of the analyst, so only it is highlighted. */
function Status({ incident: i }: { incident: IncidentSummary }) {
  if (i.reportReady) return <span className="queue-status">Closed · report ready</span>;
  if (i.closed) return <span className="queue-status">Closed as false positive</span>;
  if (!i.investigated) return <span className="queue-status">New</span>;
  if (i.awaitingApproval > 0) return <span className="queue-status needs-action">{i.awaitingApproval} awaiting approval</span>;
  return <span className="queue-status">Investigated</span>;
}

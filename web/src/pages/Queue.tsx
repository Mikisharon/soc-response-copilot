import { useEffect, useState } from "react";
import { api } from "../api";
import { SeverityBadge } from "../components/bits";
import { utcDateTime } from "../format";
import { href } from "../router";
import { useApp } from "../state";
import type { IncidentSummary } from "../types";

/** The incidents' clock is fixed (data/environment.json), so age is shown against the newest incident, not today. */
function age(createdAt: string, newest: string): string {
  const minutes = Math.round((Date.parse(newest) - Date.parse(createdAt)) / 60000);
  if (minutes < 1) return "Newest";
  if (minutes < 60) return `${minutes} min earlier`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h earlier` : `${Math.floor(hours / 24)} d earlier`;
}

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
          {incidents.map((incident) => (
            <li key={incident.id} className={`queue-item ${incident.startHere ? "start-here" : ""}`}>
              <a href={href.incident(incident.id)}>
                <span className="numeral">{incident.id.replace("INC-", "")}</span>
                <span className="queue-body">
                  {incident.startHere && <span className="start-tag">Start here</span>}
                  <span className="queue-title">{incident.title}</span>
                  <span className="queue-meta">
                    <SeverityBadge severity={incident.severity} />
                    <span>{utcDateTime(incident.createdAt)}</span>
                    <span className="muted">{age(incident.createdAt, newest)}</span>
                  </span>
                </span>
                <span className="queue-status">{status(incident)}</span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function status(i: IncidentSummary): string {
  if (i.reportReady) return "Closed · report ready";
  if (i.closed) return "Closed as false positive";
  if (!i.investigated) return "New";
  return i.awaitingApproval > 0 ? `${i.awaitingApproval} awaiting approval` : "Investigated";
}

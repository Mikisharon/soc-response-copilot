// The incident report: the narrative was written by the reporter agent in advance; what was actually done is filled in
// by code from the audit log when the incident was closed (docs/agents/reporter.md). Each part is labeled.
import { useEffect, useState } from "react";
import { api } from "../api";
import { AiLabel, CodeLabel } from "../components/bits";
import { MarkdownBlock } from "../components/Markdown";
import { utcDateTime } from "../format";
import { href } from "../router";
import { useApp } from "../state";
import type { IncidentView } from "../types";

/** Splits the template into blocks, each either AI narrative or a part filled from the audit log. */
function blocks(template: string, values: Record<string, string>): { filled: boolean; text: string }[] {
  return template.split(/\n\s*\n/).map((block) => {
    const filled = /\{\{.*?\}\}/.test(block);
    return { filled, text: block.replace(/\{\{(.*?)\}\}/g, (m, name: string) => values[name] ?? m) };
  });
}

export function ReportPage({ id }: { id: string }) {
  const { revision, setError } = useApp();
  const [incident, setIncident] = useState<IncidentView | null>(null);
  useEffect(() => {
    api.incident(id).then(setIncident).catch((e: Error) => setError(e.message));
  }, [id, revision, setError]);

  if (!incident) return <div className="band loading">Loading…</div>;
  const report = incident.case.report;
  if (!report || !incident.reportTemplate) {
    return (
      <div className="band report">
        <p className="crumbs"><a href={href.incident(id)}>{id}</a> / Report</p>
        <h1>No report yet</h1>
        <p className="lede">The report is written when the incident is closed, from what actually happened in the audit log.</p>
        <a className="button primary" href={href.incident(id)}>Back to {id}</a>
      </div>
    );
  }

  const download = () => {
    const url = URL.createObjectURL(new Blob([report.markdown], { type: "text/markdown" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `${id}-report.md` });
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="band report">
      <p className="crumbs"><a href={href.incident(id)}>{id}</a> / Report</p>
      <div className="report-head">
        <p className="meta">
          Closed {incident.case.closedAt ? utcDateTime(incident.case.closedAt) : ""} · autonomy {report.values.autonomy_level}
        </p>
        <div className="buttons">
          <button type="button" onClick={download}>Download Markdown</button>
          <a className="button quiet" href={href.audit(id)}>Audit log</a>
        </div>
      </div>
      <p className="report-legend">
        <span><AiLabel /> narrative written by the reporter agent before any decision was made</span>
        <span><CodeLabel what="From the audit log" /> filled in by code when the incident was closed</span>
      </p>
      <article className="report-body">
        {blocks(incident.reportTemplate, report.values).map((block, i) => (
          <div key={i} className={block.filled ? "block-filled" : "block-ai"}>
            <MarkdownBlock source={block.text} />
          </div>
        ))}
      </article>
    </div>
  );
}

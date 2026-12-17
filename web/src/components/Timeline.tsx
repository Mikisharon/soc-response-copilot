// The investigator's timeline with ATT&CK tags, and the raw evidence it cites. Attacker-controlled fields are shown
// as quoted data, never as instructions (GR5).
import { useEffect, useRef } from "react";
import { utcTime } from "../format";
import type { InvestigatorOutput, LogEvent } from "../types";
import { AiLabel, Panel, Tip } from "./bits";

const attackUrl = (id: string) => `https://attack.mitre.org/techniques/${id.replace(".", "/")}/`;

export function EvidenceChip({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  return <button type="button" className="chip" onClick={() => onOpen(id)} title={`Show ${id} in the evidence`}>{id}</button>;
}

export function Timeline({ investigation, events, focus, onFocus }: {
  investigation: InvestigatorOutput | null;
  events: LogEvent[];
  focus: string | null;
  onFocus: (id: string | null) => void;
}) {
  const techniques = new Map((investigation?.techniques ?? []).map((t) => [t.id, t.name]));
  const flagged = new Set((investigation?.injectionFlags ?? []).map((f) => `${f.evidence}.${f.field}`));
  return (
    <Panel title="Timeline" aside={investigation && <AiLabel />} className="timeline-panel">
      {investigation ? (
        <ol className="timeline">
          {investigation.timeline.map((entry, i) => (
            <li key={i} className={entry.evidence.includes(focus ?? "") ? "is-focus" : ""}>
              <time dateTime={entry.time}>{utcTime(entry.time)}</time>
              <div>
                <p>{entry.description}</p>
                <div className="chips">
                  {entry.attack && (
                    <Tip label={<a className="attack" href={attackUrl(entry.attack)} target="_blank" rel="noreferrer">{entry.attack}</a>}>
                      MITRE ATT&CK: {techniques.get(entry.attack) ?? entry.attack}
                    </Tip>
                  )}
                  {entry.evidence.map((id) => <EvidenceChip key={id} id={id} onOpen={onFocus} />)}
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty">The investigator builds the timeline. Until then, here is the raw evidence.</p>
      )}
      <RawEvidence events={events} focus={focus} flagged={flagged} open={!investigation || focus !== null} onFocus={onFocus} />
    </Panel>
  );
}

function RawEvidence({ events, focus, flagged, open, onFocus }: {
  events: LogEvent[]; focus: string | null; flagged: Set<string>; open: boolean; onFocus: (id: string | null) => void;
}) {
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!focus) return;
    details.current!.open = true;
    document.getElementById(`evidence-${focus}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focus]);
  const sorted = [...events].sort((a, b) => a.time.localeCompare(b.time));
  return (
    <details ref={details} className="evidence" open={open}>
      <summary>Raw evidence <span className="muted">· {events.length} log events, including unrelated activity</span></summary>
      <ol>
        {sorted.map((event) => (
          <li key={event.id} id={`evidence-${event.id}`} className={event.id === focus ? "is-focus" : ""} onClick={() => focus === event.id && onFocus(null)}>
            <div className="evidence-head">
              <code>{event.id}</code>
              <span className="muted">{utcTime(event.time)} · {event.source} · {event.type.replaceAll("_", " ")}</span>
            </div>
            <dl>
              {Object.entries(event.fields).map(([key, value]) => {
                const untrusted = event.untrustedFields.includes(key);
                return (
                  <div key={key} className={untrusted ? "untrusted" : ""}>
                    <dt>{key}</dt>
                    <dd>
                      {untrusted ? <q>{String(value)}</q> : String(value)}
                      {untrusted && <span className="untrusted-tag">{flagged.has(`${event.id}.${key}`) ? "injection attempt, ignored" : "attacker-controllable"}</span>}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </li>
        ))}
      </ol>
    </details>
  );
}

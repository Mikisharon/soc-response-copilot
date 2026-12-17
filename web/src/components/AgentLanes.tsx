// The seven agents of PRD §5, lighting up in order as the Worker streams the recorded results.
import type { AgentName } from "../types";

export const AGENTS: { name: AgentName; title: string; kind: "AI" | "Code"; does: string }[] = [
  { name: "triage", title: "Triage", kind: "AI", does: "Classifies and sets severity" },
  { name: "enrichment", title: "Enrichment", kind: "Code", does: "Looks up users, devices, IPs" },
  { name: "investigator", title: "Investigator", kind: "AI", does: "Timeline, hypotheses, ATT&CK" },
  { name: "planner", title: "Response planner", kind: "AI", does: "Proposes actions from the catalog" },
  { name: "policy", title: "Policy gate", kind: "Code", does: "Decides who must approve" },
  { name: "executor", title: "Executor", kind: "Code", does: "Runs what the gates allow" },
  { name: "reporter", title: "Reporter", kind: "AI", does: "Writes the report at close" },
];

export type LaneState = "waiting" | "running" | "done";

export function AgentLanes({ states, notes }: { states: Record<AgentName, LaneState>; notes: Partial<Record<AgentName, string>> }) {
  return (
    <ol className="lanes" aria-label="Agents">
      {AGENTS.map((agent, i) => (
        <li key={agent.name} className={`lane lane-${states[agent.name]}`} aria-current={states[agent.name] === "running" ? "step" : undefined}>
          <span className="lane-index">{i + 1}</span>
          <span className="lane-body">
            <span className="lane-title">
              {agent.title} <span className={agent.kind === "AI" ? "kind-ai" : "kind-code"}>{agent.kind}</span>
            </span>
            <span className="lane-note">
              {states[agent.name] === "running" ? "Working…" : notes[agent.name] ?? agent.does}
            </span>
          </span>
          <span className="lane-bar" aria-hidden="true" />
        </li>
      ))}
    </ol>
  );
}

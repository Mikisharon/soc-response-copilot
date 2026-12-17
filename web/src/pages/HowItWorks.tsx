import { CodeLabel, GateBadge } from "../components/bits";
import { catalog, catalogEntry, policy, type PolicyRule } from "../config";
import { evalReport } from "../evalReport";
import { BLAST_TEXT, GATE_TEXT, LEVELS, levelName, REVERSIBILITY_TEXT, target } from "../format";
import { href } from "../router";
import type { PolicyDecision } from "../types";

const FLOW = [
  { name: "Triage", kind: "AI", text: "Classifies the incident and sets severity; code rules set the starting point." },
  { name: "Enrichment", kind: "Code", text: "Looks up users, devices, IPs and domains in the simulated systems. Facts only." },
  { name: "Investigator", kind: "AI", text: "Builds the timeline, weighs a benign explanation, maps ATT&CK techniques." },
  { name: "Response planner", kind: "AI", text: "Proposes actions, only from the catalog, each citing evidence." },
  { name: "Policy gate", kind: "Code", text: "Decides, per action, whether it runs alone or who must approve." },
  { name: "Humans", kind: "You", text: "Approve, reject or modify. Two people for the riskiest actions." },
  { name: "Executor", kind: "Code", text: "Runs what the gates allow, records every change, offers undo." },
  { name: "Reporter", kind: "AI", text: "Narrative written in advance; what was done is filled from the audit log." },
];

/** Plain-English reading of a policy rule's condition, for display only. */
function describeCondition(condition: Record<string, unknown> | undefined): string {
  if (!condition) return "Everything else";
  const parts = Object.entries(condition).map(([key, value]) => {
    switch (key) {
      case "requires_human": return "the catalog says a human decides";
      case "blast_max": return `blast radius up to ${String(value)}`;
      case "blast_min": return `blast radius ${String(value)} or wider`;
      case "disruptive": return value ? "disruptive" : "not disruptive";
      case "not_irreversible": return "reversible";
      case "confidence_min": return `confidence ${String(value)}${value === "high" ? "" : " or higher"}`;
      case "confidence_max": return `confidence ${String(value)}`;
      case "reversibility": return String(value);
      default: return `${key}: ${String(value)}`;
    }
  });
  return parts.join(", ").replace(/^./, (c) => c.toUpperCase());
}

const gateOnly = (gate: PolicyDecision["gate"], typed: boolean, level: string): PolicyDecision => ({
  proposedActionId: "", gate, typedConfirmation: typed, effectiveBlast: "", effectiveConfidence: "high", firedRules: [],
  explanation: `${GATE_TEXT[gate]}${typed ? " with typed confirmation" : ""} at ${level}, as computed by the policy code in the evaluation.`,
  policyVersion: evalReport.versions.policy, level: level as PolicyDecision["level"],
});

export function HowItWorksPage() {
  return (
    <div className="how">
      <section className="band">
        <header className="page-head">
          <h1>AI proposes. Code decides who approves.</h1>
          <p className="lede">
            Seven agents handle each incident. Four are AI and three are plain code. The AI can only choose actions from a fixed
            catalog, and it never decides its own permissions: a small, tested policy on the server does.
          </p>
        </header>
        <ol className="flow" aria-label="Agent pipeline">
          {FLOW.map((step, i) => (
            <li key={step.name} className={`flow-step flow-${step.kind.toLowerCase()}`}>
              <span className="flow-index">{i + 1}</span>
              <strong>{step.name}</strong>
              <span className="flow-kind">{step.kind}</span>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
        <p className="muted small">The AI outputs are recorded offline per incident and checked by code guardrails before publishing. The recommendation never depends on the autonomy level; only the gates do.</p>
      </section>

      <section className="band alt">
        <h2>Autonomy is per action, by risk</h2>
        <p className="lede">Each level is an ordered list of rules: the first that matches sets the gate. Hard rules then apply at every level and can only make a gate stricter.</p>
        <div className="levels">
          {LEVELS.map((level) => (
            <article key={level} className="level-card">
              <h3>{levelName(level)}{policy.default_level === level && <span className="muted small"> · default</span>}</h3>
              <p>{policy.levels[level].description}</p>
              <ol className="rules">
                {policy.levels[level].rules.map((rule: PolicyRule, i) => (
                  <li key={i}><span>{describeCondition(rule.if)}</span><span className={`gate gate-${rule.gate}`}>{GATE_TEXT[rule.gate as keyof typeof GATE_TEXT]}</span></li>
                ))}
              </ol>
            </article>
          ))}
        </div>
        <h3>Hard rules, at every level</h3>
        <ul className="hard-rules">
          {policy.hard_rules.map((rule) => <li key={rule.id}><strong>{rule.id}</strong> {rule.description}</li>)}
        </ul>
      </section>

      <section className="band">
        <h2>What that means in the four incidents</h2>
        <p className="lede">Gates for every proposed action at each level, computed by the policy code during the evaluation ({evalReport.versions.policy}). Hover a gate for detail.</p>
        <div className="scroll">
          <table className="gates-table stack">
            <thead><tr><th>Incident</th><th>Action</th><th>Target</th>{LEVELS.map((l) => <th key={l}>{levelName(l)}</th>)}</tr></thead>
            <tbody>
              {evalReport.cases.flatMap((c) => c.actions.map((a) => (
                <tr key={`${c.id}.${a.proposalId}`}>
                  <td className="nowrap"><a href={href.incident(c.id)}>{c.id}</a></td>
                  <td>{catalogEntry(a.actionId)?.label ?? a.actionId}</td>
                  <td><code>{target(a.params) || "case"}</code></td>
                  {LEVELS.map((l) => <td key={l}><GateBadge decision={gateOnly(a.gates[l].gate, a.gates[l].typedConfirmation, l)} /></td>)}
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="band alt">
        <h2>The action catalog <span className="muted small">{catalog.version}</span></h2>
        <p className="lede">The only actions the planner may propose, with the risk attributes the policy reads. <CodeLabel what="config/actions.yaml" /></p>
        <div className="scroll">
          <table className="catalog-table stack">
            <thead><tr><th>Action</th><th>Blast radius</th><th>Reversibility</th><th>Disruptive</th><th>Undo</th></tr></thead>
            <tbody>
              {catalog.actions.map((a) => (
                <tr key={a.id}>
                  <td><strong>{a.label}</strong><br /><code className="muted">{a.id}</code>{a.requires_human && <span className="tag"> human decides</span>}</td>
                  <td>{BLAST_TEXT[a.blast_radius] ?? a.blast_radius}</td>
                  <td className={a.reversibility === "irreversible" ? "is-bad" : ""}>{REVERSIBILITY_TEXT[a.reversibility]}</td>
                  <td>{a.disruptive ? "Yes" : "No"}</td>
                  <td>{a.undo ?? "None"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

import { useId, type ReactNode } from "react";
import { GATE_TEXT } from "../format";
import type { PolicyDecision, Severity } from "../types";

/** Every block written by an AI agent carries this label (PRD §9). */
export function AiLabel({ what = "AI-generated" }: { what?: string }) {
  return (
    <Tip label={<span className="ai-label">{what}</span>}>
      Written offline by Claude using the project's skills, then checked by code guardrails (catalog, evidence, grounding,
      injection) before it was published. It is a recording: the AI does not run live in this demo.
    </Tip>
  );
}

export function CodeLabel({ what = "Code" }: { what?: string }) {
  return <span className="code-label">{what}</span>;
}

/** A hover and keyboard-focus explanation. */
export function Tip({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <span className={`tip ${className ?? ""}`}>
      <span className="tip-target" tabIndex={0} aria-describedby={id}>{label}</span>
      <span className="tip-body" role="tooltip" id={id}>{children}</span>
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: Severity | null }) {
  if (!severity) return <span className="sev sev-unknown">Unknown</span>;
  return <span className={`sev sev-${severity}`}>{severity[0]!.toUpperCase() + severity.slice(1)}</span>;
}

export function GateBadge({ decision }: { decision: PolicyDecision }) {
  return (
    <Tip
      className="gate-tip"
      label={
        <span className={`gate gate-${decision.gate}`}>
          {GATE_TEXT[decision.gate]}
          {decision.typedConfirmation && <span className="gate-typed"> + typed</span>}
        </span>
      }
    >
      <strong>{decision.explanation || GATE_TEXT[decision.gate]}</strong>
      <span className="tip-meta">
        Decided by the policy gate on the server · {decision.policyVersion} · {decision.level}
        {decision.firedRules.length > 0 && <> · rules {decision.firedRules.join(", ")}</>}
      </span>
      {decision.typedConfirmation && <span className="tip-meta">The approver must type the target to confirm (H1).</span>}
    </Tip>
  );
}

export function Panel({ title, aside, children, className }: { title: ReactNode; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className ?? ""}`}>
      <header className="panel-head">
        <h2>{title}</h2>
        {aside && <div className="panel-aside">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

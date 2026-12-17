// The planner's proposals, each with what, target, why, risk, confidence and the gate the server decided.
// Buttons only send requests: the Worker re-checks the gate, approvals and typed confirmation every time.
import { useState } from "react";
import { api } from "../api";
import { catalogEntry } from "../config";
import { BLAST_TEXT, REVERSIBILITY_TEXT, roleName, target, utcTime } from "../format";
import { useApp } from "../state";
import type { ActionView, PlannerOutputView, Role } from "../types";
import { AiLabel, GateBadge, Panel, Tip } from "./bits";
import { Dialog } from "./Dialog";
import { EvidenceChip } from "./Timeline";

type Pending = { kind: "typed" | "reject" | "modify"; action: ActionView } | null;

export function ResponsePlan({ actions, planner, closed, onChanged, onEvidence }: {
  actions: ActionView[];
  planner: PlannerOutputView | null;
  closed: boolean;
  onChanged: () => void;
  onEvidence: (id: string) => void;
}) {
  const { role } = useApp();
  const [dialog, setDialog] = useState<Pending>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const run = async (action: ActionView, request: () => Promise<unknown>) => {
    setBusy(action.id);
    setErrors((e) => ({ ...e, [action.id]: "" }));
    try {
      await request();
      setDialog(null);
      onChanged();
    } catch (error) {
      setErrors((e) => ({ ...e, [action.id]: (error as Error).message }));
      setDialog(null);
    } finally {
      setBusy(null);
    }
  };

  const sorted = [...actions].sort((a, b) => a.priority - b.priority);
  const waiting = actions.filter((a) => a.status === "pending").length;

  return (
    <Panel
      title="Response plan"
      aside={<>{waiting > 0 && <span className="count">{waiting} waiting for a decision</span>}<AiLabel what="Proposals: AI-generated" /></>}
      className="plan-panel"
    >
      {sorted.length === 0 ? (
        <p className="empty">The planner proposed no actions.</p>
      ) : (
        <ol className="plan">
          {sorted.map((action) => (
            <PlanRow
              key={action.id}
              action={action}
              role={role}
              closed={closed}
              busy={busy === action.id}
              error={errors[action.id] ?? ""}
              onApprove={() => (action.decision.typedConfirmation ? setDialog({ kind: "typed", action }) : run(action, () => api.approve(action.id, role)))}
              onReject={() => setDialog({ kind: "reject", action })}
              onModify={() => setDialog({ kind: "modify", action })}
              onUndo={() => run(action, () => api.undo(action.id, role))}
              onEvidence={onEvidence}
            />
          ))}
        </ol>
      )}

      {planner && planner.notDoing.length > 0 && (
        <details className="not-doing">
          <summary>Considered and not proposed <span className="muted">· {planner.notDoing.length}</span> <AiLabel /></summary>
          <ul>
            {planner.notDoing.map((n) => (
              <li key={n.actionId}><strong>{catalogEntry(n.actionId)?.label ?? n.actionId}</strong> {n.reason}</li>
            ))}
          </ul>
        </details>
      )}

      {dialog?.kind === "typed" && (
        <TypedConfirm action={dialog.action} role={role} busy={busy !== null} onCancel={() => setDialog(null)}
          onConfirm={(typed) => run(dialog.action, () => api.approve(dialog.action.id, role, typed))} />
      )}
      {dialog?.kind === "reject" && (
        <RejectDialog action={dialog.action} busy={busy !== null} onCancel={() => setDialog(null)}
          onReject={(reason) => run(dialog.action, () => api.reject(dialog.action.id, role, reason))} />
      )}
      {dialog?.kind === "modify" && (
        <ModifyDialog action={dialog.action} busy={busy !== null} onCancel={() => setDialog(null)}
          onModify={(params) => run(dialog.action, () => api.modify(dialog.action.id, role, params))} />
      )}
    </Panel>
  );
}

function PlanRow({ action, role, closed, busy, error, onApprove, onReject, onModify, onUndo, onEvidence }: {
  action: ActionView; role: Role; closed: boolean; busy: boolean; error: string;
  onApprove: () => void; onReject: () => void; onModify: () => void; onUndo: () => void; onEvidence: (id: string) => void;
}) {
  const { decision } = action;
  const capped = decision.effectiveConfidence !== action.confidence;
  const approvedBy = new Set(action.approvals.map((a) => a.role));
  const other: Role = role === "analyst" ? "lead" : "analyst";
  const alreadyApproved = approvedBy.has(role);
  const canDecide = action.status === "pending" && !closed;
  const entry = catalogEntry(action.actionId);

  return (
    <li className={`plan-row status-${action.status} gate-row-${decision.gate}`}>
      <div className="plan-what">
        <span className="plan-priority" aria-label={`Priority ${action.priority}`}>{action.priority}</span>
        <div>
          <h3>{action.label}</h3>
          <p className="plan-target">{target(action.params) || <span className="muted">This case</span>}</p>
          {action.params.text && <p className="plan-param">“{action.params.text}”</p>}
          {action.params.reason && <p className="plan-param">“{action.params.reason}”</p>}
        </div>
      </div>
      <div className="plan-why">
        <p>{action.rationale}</p>
        <div className="chips">{action.evidence.map((id) => <EvidenceChip key={id} id={id} onOpen={onEvidence} />)}</div>
      </div>
      <dl className="plan-risk">
        <div><dt>Blast radius</dt><dd>{BLAST_TEXT[decision.effectiveBlast] ?? decision.effectiveBlast}
          {action.blastRadius && decision.effectiveBlast !== action.blastRadius && <span className="muted"> (raised from {BLAST_TEXT[action.blastRadius]?.toLowerCase()})</span>}</dd></div>
        <div><dt>Reversibility</dt><dd className={action.reversibility === "irreversible" ? "is-bad" : ""}>{action.reversibility ? REVERSIBILITY_TEXT[action.reversibility] : "Unknown"}</dd></div>
        <div><dt>Confidence</dt><dd>
          {decision.effectiveConfidence[0]!.toUpperCase() + decision.effectiveConfidence.slice(1)}
          {capped && <Tip label={<span className="capped">capped</span>}>The planner said {action.confidence}; code capped it because the evidence comes from fewer than two systems (GR3).</Tip>}
        </dd></div>
      </dl>
      <div className="plan-decide">
        <GateBadge decision={decision} />
        {decision.gate === "approve_two" && action.status === "pending" && (
          <p className="approvals">
            <span className={approvedBy.has("analyst") ? "ok" : ""}>Analyst {approvedBy.has("analyst") ? "✓" : "–"}</span>
            <span className={approvedBy.has("lead") ? "ok" : ""}>SOC Lead {approvedBy.has("lead") ? "✓" : "–"}</span>
          </p>
        )}
        <Outcome action={action} />
        {canDecide && decision.gate !== "auto" && (
          <div className="buttons">
            {decision.gate !== "blocked" && (
              <button type="button" className="primary" disabled={busy || alreadyApproved} onClick={onApprove}>
                {decision.gate === "approve_two" ? `Approve as ${roleName(role)}` : "Approve"}
              </button>
            )}
            <button type="button" disabled={busy} onClick={onReject}>Reject</button>
            {entry && Object.keys(entry.params).some((p) => p !== "text" && p !== "reason") && (
              <button type="button" className="quiet" disabled={busy} onClick={onModify}>Modify</button>
            )}
          </div>
        )}
        {canDecide && alreadyApproved && decision.gate === "approve_two" && (
          <p className="hint">Switch to <strong>{roleName(other)}</strong> at the top to give the second approval.</p>
        )}
        {action.status === "executed" && (
          action.canUndo
            ? !closed && <button type="button" className="quiet" disabled={busy} onClick={onUndo}>Undo</button>
            : <p className="hint">{action.reversibility === "irreversible" ? "Irreversible: there is no undo." : "Nothing to undo."}</p>
        )}
        {error && <p className="error" role="alert">{error}</p>}
      </div>
    </li>
  );
}

function Outcome({ action }: { action: ActionView }) {
  const approvers = action.approvals.map((a) => `${roleName(a.role)} ${utcTime(a.time)}`).join(", ");
  if (action.status === "executed") {
    return <p className="outcome done">{action.approvals.length === 0 ? "Ran automatically" : `Done · approved by ${approvers}`}</p>;
  }
  if (action.status === "undone") return <p className="outcome undone">Undone</p>;
  if (action.status === "rejected") return <p className="outcome rejected">Rejected</p>;
  if (action.needsHuman) return <p className="outcome failed">Last attempt failed; a human decides next</p>;
  return null;
}

function TypedConfirm({ action, role, busy, onCancel, onConfirm }: {
  action: ActionView; role: Role; busy: boolean; onCancel: () => void; onConfirm: (typed: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const expected = action.confirmationTarget ?? "";
  return (
    <Dialog title="Confirm an irreversible action" onClose={onCancel}>
      <p><strong>{action.label}</strong> on <code>{target(action.params)}</code> cannot be undone.</p>
      <p className="muted">{action.decision.explanation}</p>
      <form onSubmit={(e) => { e.preventDefault(); if (typed.trim() === expected) onConfirm(typed.trim()); }}>
        <label htmlFor="typed-confirmation">Type <code className="typed-target">{expected}</code> to approve as {roleName(role)}</label>
        <input id="typed-confirmation" autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <div className="buttons">
          <button type="submit" className="primary danger" disabled={busy || typed.trim() !== expected}>Approve</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

const REJECT_REASONS = ["Not enough evidence", "Too disruptive for the business", "Wrong target", "Already handled elsewhere", "Other"];

function RejectDialog({ action, busy, onCancel, onReject }: {
  action: ActionView; busy: boolean; onCancel: () => void; onReject: (reason: string) => void;
}) {
  const [choice, setChoice] = useState(REJECT_REASONS[0]!);
  const [note, setNote] = useState("");
  const reason = [choice === "Other" ? "" : choice, note.trim()].filter(Boolean).join(": ");
  return (
    <Dialog title={`Reject: ${action.label}`} onClose={onCancel}>
      <p className="muted">Rejections are logged with their reason and used in the evaluation.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (reason) onReject(reason); }}>
        <fieldset className="choices">
          <legend>Reason</legend>
          {REJECT_REASONS.map((r) => (
            <label key={r}><input type="radio" name="reject-reason" checked={choice === r} onChange={() => setChoice(r)} /> {r}</label>
          ))}
        </fieldset>
        <label htmlFor="reject-note">Details {choice === "Other" ? "(required)" : "(optional)"}</label>
        <textarea id="reject-note" rows={3} maxLength={400} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="buttons">
          <button type="submit" className="primary" disabled={busy || !reason}>Reject action</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

function ModifyDialog({ action, busy, onCancel, onModify }: {
  action: ActionView; busy: boolean; onCancel: () => void; onModify: (params: Record<string, string>) => void;
}) {
  const [params, setParams] = useState(action.params);
  return (
    <Dialog title={`Modify: ${action.label}`} onClose={onCancel}>
      <p className="muted">The modified action goes through the policy gate again, and earlier approvals no longer count.</p>
      <form onSubmit={(e) => { e.preventDefault(); onModify(params); }}>
        {Object.entries(params).map(([key, value]) => (
          <div key={key} className="field">
            <label htmlFor={`param-${key}`}>{key.replaceAll("_", " ")}</label>
            <input id={`param-${key}`} value={value} maxLength={200} spellCheck={false} onChange={(e) => setParams({ ...params, [key]: e.target.value })} />
          </div>
        ))}
        <div className="buttons">
          <button type="submit" className="primary" disabled={busy || JSON.stringify(params) === JSON.stringify(action.params)}>Send to the policy gate</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </div>
      </form>
    </Dialog>
  );
}

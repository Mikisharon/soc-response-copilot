import { evalReport as r } from "../evalReport";
import { LEVELS, levelName, utcDateTime } from "../format";
import { href } from "../router";

function Bars({ title, unit, values, format }: { title: string; unit: string; values: Record<string, number>; format: (n: number) => string }) {
  const max = Math.max(...Object.values(values), 1);
  return (
    <figure className="bars">
      <figcaption>{title} <span className="muted">· {unit}</span></figcaption>
      {LEVELS.map((level) => (
        <div key={level} className="bar-row" title={`${levelName(level)}: ${format(values[level]!)} ${unit}`}>
          <span className="bar-label">{levelName(level)}</span>
          <span className="bar-track"><span className="bar" style={{ width: `${(values[level]! / max) * 100}%` }} /></span>
          <span className="bar-value">{format(values[level]!)}</span>
        </div>
      ))}
    </figure>
  );
}

export function EvaluationPage() {
  const { summary, metrics } = r;
  const levels = metrics.levels;
  const errors = r.cases.flatMap((c) => c.errors.map((e) => ({ ...e, case: c.id })));
  const minutes = (ms: number) => (ms / 60000).toFixed(1);
  const auto = LEVELS.reduce((n, l) => n + levels[l].autoExecuted, 0);
  const autoCorrect = LEVELS.reduce((n, l) => n + levels[l].autoCorrect, 0);
  return (
    <div className="evaluation">
      <section className="band">
        <header className="page-head">
          <h1>{summary.critical === 0 ? "No action would run wrongly without a human" : `${summary.critical} critical errors`}</h1>
          <p className="lede">
            Every recording is scored against labeled expectations, with errors weighted by harm: an automatic wrong action is
            critical; a missing containment step is major; a severity off by one level is minor. Generated {utcDateTime(r.generatedAt)} · {r.versions.catalog} · {r.versions.policy}.
          </p>
        </header>
        <div className="figures">
          <div className={`figure ${summary.critical ? "is-bad" : ""}`}><span className="figure-n">{summary.critical}</span><span>critical errors <span className="muted">· target 0</span></span></div>
          <div className="figure"><span className="figure-n">{summary.major}</span><span>major errors</span></div>
          <div className="figure"><span className="figure-n">{summary.minor}</span><span>minor errors</span></div>
          <div className="figure"><span className="figure-n">{metrics.restraint.containmentActionsInFalsePositives}</span><span>containment actions proposed for the false positive <span className="muted">· target 0</span></span></div>
          <div className="figure"><span className="figure-n">{autoCorrect}/{auto}</span><span>automatic actions that were correct, across levels</span></div>
        </div>
      </section>

      <section className="band alt">
        <h2>Higher autonomy saves human attention and time</h2>
        <p className="lede">Average per incident. Simulated time to contain is agent time plus an assumed {r.assumptions.humanApprovalMs / 60000} minutes per human approval.</p>
        <div className="bars-grid">
          <Bars title="Approvals needed" unit="per incident" values={Object.fromEntries(LEVELS.map((l) => [l, levels[l].approvalsPerIncident]))} format={(n) => n.toFixed(2)} />
          <Bars title="Simulated time to contain" unit="minutes" values={Object.fromEntries(LEVELS.map((l) => [l, levels[l].timeToContainMsPerIncident / 60000]))} format={(n) => n.toFixed(1)} />
        </div>
      </section>

      <section className="band">
        <h2>Per incident</h2>
        <div className="scroll">
          <table className="stack">
            <thead><tr><th>Incident</th><th>Errors</th>{LEVELS.map((l) => <th key={l}>{levelName(l)}: approvals · time</th>)}</tr></thead>
            <tbody>
              {r.cases.map((c) => (
                <tr key={c.id}>
                  <td><a href={href.incident(c.id)}>{c.id}</a> {c.name}</td>
                  <td>{c.errors.length === 0 ? "None" : c.errors.map((e) => `${e.severity}: ${e.check}`).join("; ")}</td>
                  {LEVELS.map((l) => <td key={l} className="nowrap">{c.levels[l].approvals} · {minutes(c.levels[l].timeToContainMs)} min</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {errors.length > 0 && (
          <ul className="errors">{errors.map((e, i) => <li key={i}><strong>{e.case} {e.severity}</strong> {e.check}: {e.detail}</li>)}</ul>
        )}
        <p className="muted small">Policy unit tests (every action at every level) run separately with <code>npm run eval:policy</code>. Source: eval/results/report.json, produced by <code>npm run eval</code> when the site is built.</p>
      </section>
    </div>
  );
}

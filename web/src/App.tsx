import { API_URL } from "./api";
import { policy } from "./config";
import { LEVELS, levelName, roleName } from "./format";
import { AuditPage } from "./pages/Audit";
import { EvaluationPage } from "./pages/Evaluation";
import { HowItWorksPage } from "./pages/HowItWorks";
import { IncidentPage } from "./pages/Incident";
import { QueuePage } from "./pages/Queue";
import { ReportPage } from "./pages/Report";
import { href, useRoute, type Route } from "./router";
import { useApp } from "./state";
import type { Role } from "./types";

const STATIC_PAGES: Route["page"][] = ["how", "evaluation"];

export function App() {
  const route = useRoute();
  const app = useApp();
  const needsServer = !STATIC_PAGES.includes(route.page);
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <div className="top-row">
          <a className="brand" href={href.queue}>SOC Response Copilot</a>
          <nav className="nav" aria-label="Pages">
            <a href={href.queue} aria-current={route.page === "queue" || route.page === "incident" || route.page === "report" ? "page" : undefined}>Incidents</a>
            <a href={href.audit()} aria-current={route.page === "audit" ? "page" : undefined}>Audit log</a>
            <a href={href.how} aria-current={route.page === "how" ? "page" : undefined}>How it works</a>
            <a href={href.evaluation} aria-current={route.page === "evaluation" ? "page" : undefined}>Evaluation</a>
          </nav>
        </div>
        <div className="controls">
          <div className="control">
            <span className="control-label" id="role-label">You are</span>
            <div className="segmented" role="radiogroup" aria-labelledby="role-label">
              {(["analyst", "lead"] as Role[]).map((r) => (
                <button key={r} type="button" role="radio" aria-checked={app.role === r} onClick={() => app.setRole(r)}>{roleName(r)}</button>
              ))}
            </div>
          </div>
          <div className="control">
            <span className="control-label" id="level-label">Autonomy</span>
            <div className="segmented" role="radiogroup" aria-labelledby="level-label">
              {LEVELS.map((l) => (
                <button key={l} type="button" role="radio" aria-checked={app.level === l} disabled={!app.level || app.changing}
                  title={policy.levels[l].description} onClick={() => app.changeLevel(l)}>{levelName(l)}</button>
              ))}
            </div>
          </div>
          <button type="button" className="quiet small" onClick={() => { if (confirm("Start a fresh demo session? Your decisions so far will be discarded.")) void app.resetDemo(); }}>Reset demo</button>
        </div>
      </header>

      {app.banner && <ChangeBanner />}
      {app.error && (
        <div className="toast" role="alert">
          <span>{app.error}</span>
          <button type="button" className="quiet small" onClick={() => app.setError(null)}>Dismiss</button>
        </div>
      )}

      <main id="main">
        {needsServer && app.ready && app.offline ? (
          <div className="band offline">
            <h1>The demo server is not reachable</h1>
            <p className="lede">{app.offline} The incidents, approvals and audit log live on a Cloudflare Worker so that gates are enforced on the server.</p>
            <p>You can still read <a href={href.how}>How it works</a> and the <a href={href.evaluation}>Evaluation</a>.</p>
            <p className="muted small">API: <code>{API_URL}</code></p>
          </div>
        ) : needsServer && !app.ready ? (
          <div className="band loading">Starting your demo session…</div>
        ) : (
          <Page route={route} />
        )}
      </main>
      <footer className="foot band">
        <p>All people, companies, domains and IP addresses are fictional. AI outputs are recorded and labeled; gates and execution run in code on the server.</p>
      </footer>
    </>
  );
}

function Page({ route }: { route: Route }) {
  switch (route.page) {
    case "queue": return <QueuePage />;
    case "incident": return <IncidentPage key={route.id} id={route.id} />;
    case "report": return <ReportPage id={route.id} />;
    case "audit": return <AuditPage incident={route.incident} />;
    case "how": return <HowItWorksPage />;
    case "evaluation": return <EvaluationPage />;
  }
}

/** Explains an autonomy change: what ran automatically and what still waits for people. */
function ChangeBanner() {
  const { banner, dismissBanner } = useApp();
  if (!banner) return null;
  const { changes, events, from, level } = banner;
  const ran = events.filter((e) => e.type === "executed" && !e.detail.startsWith("failed"));
  const regated = events.filter((e) => e.type === "gated").length;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return (
    <div className="banner" role="status">
      <div>
        <strong>Autonomy: {levelName(from)} → {levelName(level)}.</strong>{" "}
        {regated === 0 && ran.length === 0
          ? "No pending action changed gate."
          : <>{plural(changes.executedAutomatically, "action ran automatically", "actions ran automatically")}
            {"; "}{plural(changes.needApproval, "still needs one approval", "still need one approval")}
            {"; "}{plural(changes.needTwoApprovals, "still needs two approvals", "still need two approvals")}.</>}
        {ran.length > 0 && <ul>{ran.map((e) => <li key={e.id}>{e.detail.replace(/ by AI \(policy: \w+\)$/, "")}</li>)}</ul>}
        <p className="muted small">The AI's recommendations did not change; only who must approve them. Actions already executed stay as they are.</p>
      </div>
      <button type="button" className="quiet small" onClick={dismissBanner}>Dismiss</button>
    </div>
  );
}

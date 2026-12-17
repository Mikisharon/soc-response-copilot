// Users, devices, IPs and more, as the enrichment agent found them, with their live state in this session's simulated
// systems. When an action runs or is undone, the changed line is marked.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ActionView, IncidentView } from "../types";
import { Panel } from "./bits";

type Fact = { key: string; label: string; value: string; bad?: boolean; contained?: boolean };
type Card = { key: string; kind: string; title: string; subtitle: string; tags: string[]; facts: Fact[] };

function buildCards(incident: IncidentView): Card[] {
  const e = incident.entities;
  const s = incident.systemState;
  if (!e || !s) return [];
  const travel = (id: string) => e.hr.find((h) => h.userId === id)?.travel;
  const prior = (id: string) => e.priorIncidents.find((p) => p.entity === id)?.count90d ?? null;
  const priorFact = (id: string): Fact[] => {
    const n = prior(id);
    return n ? [{ key: "prior", label: "Earlier incidents (90 days)", value: String(n) }] : [];
  };
  const cards: Card[] = [];
  for (const user of e.users) {
    const st = s.users.find((u) => u.id === user.id);
    const t = travel(user.id);
    cards.push({
      key: `user:${user.id}`, kind: "User", title: user.name, subtitle: `${user.id} · ${user.title}, ${user.department}`,
      tags: user.vip ? ["VIP"] : [],
      facts: [
        { key: "enabled", label: "Account", value: st?.enabled ?? user.enabled ? "Enabled" : "Disabled", contained: !(st?.enabled ?? user.enabled) },
        ...(st ? [
          { key: "sessions", label: "Sessions", value: st.activeSessions ? `${st.activeSessions} active` : "None active", contained: st.activeSessions === 0 },
          { key: "creds", label: "Credentials", value: st.credentialsReset ? "Reset required" : "Valid", contained: st.credentialsReset },
          { key: "mfa", label: "MFA devices", value: String(st.mfaDevices) },
          ...st.mailRules.map((r) => ({
            key: `rule:${r.id}`, label: `Mailbox rule ${r.id}`,
            value: `${r.forwardTo ? `Forwards to ${r.forwardTo}` : "No forwarding"} · ${r.removed ? "Removed" : "Active"}`,
            bad: !r.removed && r.forwardTo !== null, contained: r.removed,
          })),
        ] : []),
        ...(t ? [{ key: "travel", label: "Travel on file", value: `${t.city}, ${t.from} to ${t.to}` }] : []),
        ...priorFact(user.id),
      ],
    });
  }
  for (const host of e.hosts) {
    const st = s.hosts.find((h) => h.id === host.id);
    cards.push({
      key: `host:${host.id}`, kind: host.role === "server" ? "Server" : "Device", title: host.hostname,
      subtitle: `${host.id} · ${host.os}${host.owner ? ` · used by ${host.owner}` : ""}`, tags: host.role === "server" ? ["Server"] : [],
      facts: [
        { key: "net", label: "Network", value: st?.isolated ?? host.isolated ? "Isolated" : "Connected", contained: st?.isolated ?? host.isolated },
        { key: "edr", label: "EDR agent", value: host.edrHealthy ? "Healthy" : "Not responding", bad: !host.edrHealthy },
        ...(st?.processes ?? []).map((p) => ({
          key: `proc:${p.id}`, label: `Process ${p.id}`, value: `${p.name} · ${p.status === "running" ? "Running" : "Terminated, file quarantined"}`,
          contained: p.status === "quarantined",
        })),
        ...priorFact(host.id),
      ],
    });
  }
  for (const share of s.shares) {
    cards.push({
      key: `share:${share.id}`, kind: "File share", title: share.id, subtitle: `on ${share.hostId}`, tags: [],
      facts: [{ key: "ro", label: "Access", value: share.readOnly ? "Read-only" : "Read-write", contained: share.readOnly }],
    });
  }
  for (const msg of s.messages) {
    cards.push({
      key: `msg:${msg.id}`, kind: "Message", title: msg.id, subtitle: `${msg.recipients} recipients`, tags: [],
      facts: [{ key: "purged", label: "Mailboxes", value: msg.purged ? "Deleted everywhere" : `In ${msg.recipients} mailboxes`, contained: msg.purged }],
    });
  }
  for (const ip of e.ips) {
    const st = s.ips.find((i) => i.ip === ip.ip);
    cards.push({
      key: `ip:${ip.ip}`, kind: "IP address", title: ip.ip, subtitle: `${ip.org} · ${ip.city}, ${ip.country}`,
      tags: [ip.reputation, ...ip.tags],
      facts: [
        { key: "rep", label: "Threat intel", value: ip.reputation, bad: ip.reputation === "malicious" || ip.reputation === "suspicious" },
        { key: "fw", label: "Firewall", value: st?.blocked ? "Blocked" : "Allowed", contained: st?.blocked },
        ...priorFact(ip.ip),
      ],
    });
  }
  for (const domain of e.domains) {
    const st = s.domains.find((d) => d.domain === domain.domain);
    cards.push({
      key: `domain:${domain.domain}`, kind: "Domain", title: domain.domain,
      subtitle: domain.registeredDaysAgo === null ? "Registration date unknown" : `Registered ${domain.registeredDaysAgo} days ago`,
      tags: [domain.reputation, ...domain.tags],
      facts: [
        { key: "rep", label: "Threat intel", value: domain.reputation, bad: domain.reputation === "malicious" || domain.reputation === "suspicious" },
        { key: "mail", label: "Mail gateway", value: st?.blocked ? "Blocked" : "Allowed", contained: st?.blocked },
      ],
    });
  }
  return cards;
}

/** Entities named in alerts or in proposed actions come first; the rest of the evidence is folded away. */
function involvedKeys(incident: IncidentView, actions: ActionView[]): Set<string> {
  const names = new Set([...incident.alerts.flatMap((a) => a.entities), ...actions.flatMap((a) => Object.values(a.params))]);
  const hostsOfShares = new Set((incident.systemState?.shares ?? []).map((s) => s.id));
  return new Set([...names].flatMap((n) => [`user:${n}`, `host:${n}`, `ip:${n}`, `domain:${n}`, `msg:${n}`, ...(hostsOfShares.has(n) ? [`share:${n}`] : [])]));
}

export function Entities({ incident }: { incident: IncidentView }) {
  const cards = buildCards(incident);
  const involved = involvedKeys(incident, incident.actions);
  const main = cards.filter((c) => involved.has(c.key));
  const rest = cards.filter((c) => !involved.has(c.key));

  // Mark facts that changed since the last render: the visible effect of executing or undoing an action.
  const previous = useRef<Map<string, string> | null>(null);
  const [changed, setChanged] = useState<Set<string>>(new Set());
  const signature = cards.flatMap((c) => c.facts.map((f) => `${c.key}/${f.key}=${f.value}`)).join("|");
  useEffect(() => {
    const now = new Map(cards.flatMap((c) => c.facts.map((f): [string, string] => [`${c.key}/${f.key}`, f.value])));
    if (previous.current) {
      const diff = new Set([...now].filter(([k, v]) => previous.current!.has(k) && previous.current!.get(k) !== v).map(([k]) => k));
      if (diff.size) {
        setChanged(diff);
        const timer = setTimeout(() => setChanged(new Set()), 4000);
        previous.current = now;
        return () => clearTimeout(timer);
      }
    }
    previous.current = now;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  const render = (c: Card): ReactNode => (
    <article key={c.key} className="entity">
      <header>
        <span className="entity-kind">{c.kind}</span>
        <h3>{c.title}</h3>
        <p className="muted">{c.subtitle}</p>
        {c.tags.length > 0 && <p className="tags">{c.tags.map((t) => <span key={t} className={`tag tag-${t}`}>{t}</span>)}</p>}
      </header>
      <dl>
        {c.facts.map((f) => (
          <div key={f.key} className={`fact ${f.bad ? "is-bad" : ""} ${f.contained ? "is-contained" : ""} ${changed.has(`${c.key}/${f.key}`) ? "is-changed" : ""}`}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
    </article>
  );

  return (
    <Panel title="Entities" aside={<span className="muted small">Live state in the simulated systems</span>} className="entities-panel">
      {cards.length === 0 ? <p className="empty">No entity records.</p> : <div className="entity-list">{main.map(render)}</div>}
      {rest.length > 0 && (
        <details className="more-entities">
          <summary>{rest.length} more entities in the evidence</summary>
          <div className="entity-list">{rest.map(render)}</div>
        </details>
      )}
    </Panel>
  );
}

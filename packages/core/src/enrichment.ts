// Enrichment agent (docs/agents/enrichment.md): exact facts from the simulated systems. No LLM, no inference.
import type { AgentResult, DomainInfo, EnrichmentOutput, Host, Incident, IpInfo, User } from "./contracts";
import { edr, hr, idp, intel, type Environment } from "./sim";

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const DOMAIN = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
/** Log fields that contain a domain: as an address, a link (possibly defanged) or the bare name. */
const DOMAIN_FIELDS = ["sender", "senderDomain", "url", "forwardTo"];
const DAY_MS = 24 * 60 * 60 * 1000;

/** The domain in "a@b.test", "hxxps://b[.]test/path" or "b.test", or null if there is no valid one. */
function domainIn(text: string): string | null {
  const refanged = text.trim().toLowerCase().replaceAll("[.]", ".");
  const authority = refanged.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#]/)[0]!;
  const domain = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d+$/, "");
  return DOMAIN.test(domain) ? domain : null;
}

export function enrich(incident: Incident, environment: Environment): AgentResult<EnrichmentOutput> {
  const warnings: string[] = [];
  const userIds = new Set<string>();
  const hostIds = new Set<string>();
  const ipAddresses = new Set<string>();

  const domainNames = new Set<string>();

  for (const { id, fields } of incident.events) {
    if (fields.user !== undefined) userIds.add(String(fields.user));
    if (fields.host !== undefined) hostIds.add(String(fields.host));
    if (fields.server !== undefined) hostIds.add(String(fields.server));
    if (fields.ip !== undefined) ipAddresses.add(String(fields.ip));
    for (const name of DOMAIN_FIELDS) {
      if (fields[name] === undefined) continue;
      const domain = domainIn(String(fields[name]));
      if (domain) domainNames.add(domain);
      // The text is attacker-controlled, so the warning names the field instead of quoting it.
      else warnings.push(`No valid domain in ${id}.${name}`);
    }
  }
  // Alerts list entities without their type.
  for (const entity of incident.alerts.flatMap((a) => a.entities)) {
    if (IPV4.test(entity)) ipAddresses.add(entity);
    else if (idp.getUser(environment, entity)) userIds.add(entity);
    else if (edr.getHost(environment, entity)) hostIds.add(entity);
    else if (!userIds.has(entity) && !hostIds.has(entity)) warnings.push(`No record for alert entity "${entity}"`);
  }

  const lookUp = <T>(ids: Set<string>, kind: string, find: (id: string) => T | null): T[] =>
    [...ids].sort().flatMap((id) => {
      const record = find(id);
      if (record === null) warnings.push(`No ${kind} record for "${id}"`);
      return record ?? [];
    });

  const users: User[] = lookUp(userIds, "user", (id) => idp.getUser(environment, id));
  const hosts: Host[] = lookUp(hostIds, "host", (id) => edr.getHost(environment, id));
  const ips: IpInfo[] = [...ipAddresses].sort().map((ip) => {
    const record = intel.lookupIp(environment, ip);
    if (record) return record;
    warnings.push(`No threat-intel record for ${ip}`);
    return { ip, asn: "unknown", org: "unknown", country: "unknown", city: "unknown", reputation: "unknown", tags: [] };
  });

  const domains: DomainInfo[] = [...domainNames].sort().map((domain) => {
    const record = intel.lookupDomain(environment, domain);
    if (record) return record;
    warnings.push(`No threat-intel record for ${domain}`);
    return { domain, reputation: "unknown", registeredDaysAgo: null, tags: [] };
  });

  const incidentDate = incident.createdAt.slice(0, 10);
  const now = Date.parse(environment.now);
  const recentIncidents = environment.priorIncidents.filter((p) => {
    const age = now - Date.parse(p.time);
    return age >= 0 && age <= 90 * DAY_MS;
  });

  return {
    agent: "enrichment",
    status: warnings.length === 0 ? "ok" : "partial",
    durationMs: 0, // measured by the caller: this function has no clock
    data: {
      users,
      hosts,
      ips,
      domains,
      // Only a notice that covers the day of the incident is relevant to it.
      hr: users.map(({ id }) => {
        const notice = hr.getTravelNotices(environment, id).find((t) => t.from <= incidentDate && incidentDate <= t.to);
        return notice ? { userId: id, travel: { city: notice.city, from: notice.from, to: notice.to } } : { userId: id };
      }),
      priorIncidents: [...users.map((u) => u.id), ...hosts.map((h) => h.id), ...ips.map((i) => i.ip)].map((entity) => ({
        entity,
        count90d: recentIncidents.filter((p) => p.entity === entity).length,
      })),
    },
    warnings,
    aiGenerated: false,
  };
}

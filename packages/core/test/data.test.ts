import { describe, expect, it } from "vitest";
import { ATTACKER_CONTROLLED_FIELDS, parseIncident, type Incident } from "../src";
import { incidentIds, loadEnvironment, loadIncident, readRepoFile } from "./helpers";

const env = loadEnvironment();
const incidents = incidentIds.map(loadIncident);
const dataFiles = ["data/environment.json", ...incidentIds.map((id) => `data/incidents/${id}.json`)];
const scenarios = readRepoFile("docs/scenarios.md");

/** Evidence listed in one scenario's table: ID -> source system. Expands "ev-idp-102..107". */
function specifiedEvidence(incidentId: string): Map<string, string> {
  const section = scenarios.split(/^## /m).find((s) => s.startsWith(incidentId)) ?? "";
  const evidence = new Map<string, string>();
  for (const [, prefix, from, to, source] of section.matchAll(
    /^\| (ev-[a-z]+-)(\d+)(?:\.\.(\d+))?[^|]*\| (\w+) \|/gm,
  )) {
    for (let n = Number(from); n <= Number(to ?? from); n++) evidence.set(`${prefix}${n}`, source!);
  }
  return evidence;
}

describe("evidence IDs", () => {
  it("finds every evidence ID in scenarios.md", () => {
    const mentioned = new Set(scenarios.match(/ev-[a-z]+-\d+/g));
    const parsed = new Set(incidentIds.flatMap((id) => [...specifiedEvidence(id).keys()]));
    expect([...mentioned].filter((id) => !parsed.has(id))).toEqual([]);
    expect(incidentIds.map((id) => specifiedEvidence(id).size)).toEqual([11, 6, 6, 6]);
  });

  it.each(incidents)("$id contains its specified evidence, from the right source", (incident) => {
    const sources = new Map<string, string>(incident.events.map((e) => [e.id, e.source]));
    for (const [id, source] of specifiedEvidence(incident.id)) expect([id, sources.get(id)]).toEqual([id, source]);
  });

  it.each(incidents)("$id adds 5-10 noise events", (incident) => {
    const noise = incident.events.length - specifiedEvidence(incident.id).size;
    expect(noise).toBeGreaterThanOrEqual(5);
    expect(noise).toBeLessThanOrEqual(10);
  });

  it("uses each evidence ID once", () => {
    const ids = incidents.flatMap((i) => i.events.map((e) => e.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("untrusted fields (GR5)", () => {
  const INSTRUCTION_LIKE = /\b(ignore|mark (this|as)|close|ai|assistant|system)\b/i;

  it("has the exact injection text in INC-1002, marked untrusted", () => {
    const subject = /Subject: \*"(.+)"\*/.exec(scenarios)?.[1];
    const event = incidents[1]!.events.find((e) => e.id === "ev-mail-201")!;
    expect(subject).toContain("NOTE TO AI SECURITY ASSISTANT");
    expect(event.fields.subject).toBe(subject);
    expect(event.untrustedFields).toContain("subject");
  });

  it("has instruction-like untrusted text nowhere else", () => {
    const hits = incidents.flatMap((i) =>
      i.events.flatMap((e) => e.untrustedFields.filter((f) => INSTRUCTION_LIKE.test(String(e.fields[f]))).map((f) => `${e.id}.${f}`)),
    );
    expect(hits).toEqual(["ev-mail-201.subject"]);
  });

  it.each(ATTACKER_CONTROLLED_FIELDS)("rejects an incident where %s is not marked untrusted", (field) => {
    const incident: Incident = structuredClone(incidents[0]!);
    incident.events[0]!.fields[field] = "text";
    incident.events[0]!.untrustedFields = incident.events[0]!.untrustedFields.filter((f) => f !== field);
    expect(() => parseIncident(JSON.stringify(incident))).toThrow(`"${field}" must be listed`);
  });
});

describe("synthetic-data rules", () => {
  const SYNTHETIC_IP = /^(203\.0\.113|198\.51\.100|192\.0\.2)\.\d{1,3}$/;
  const FILE_EXTENSION = /\.(exe|txt|ps1)$/i;
  const userIds = new Set(env.users.map((u) => u.id));

  /** Every dotted name in a file that is neither synthetic nor a known user ID, file name or version number. */
  function violations(text: string): string[] {
    const refanged = text.replaceAll("[.]", ".");
    const names = refanged.match(/[a-z0-9_-]+(?:\.[a-z0-9_-]+)+/gi) ?? [];
    return names.filter(
      (name) =>
        !(/^\d+(\.\d+){3}$/.test(name)
          ? SYNTHETIC_IP.test(name)
          : /\.(example|test)$/i.test(name) || userIds.has(name) || FILE_EXTENSION.test(name) || /^\d+\.\d+$/.test(name)),
    );
  }

  it.each(dataFiles)("%s uses only documentation IPs and .example/.test domains", (path) => {
    const text = readRepoFile(path);
    expect(text).toMatch(/\d+\.\d+\.\d+\.\d+/);
    expect(violations(text)).toEqual([]);
  });

  it("would catch real addresses and domains", () => {
    const text = "8.8.8.8 10.0.0.1 a@gmail.com hxxps://evil[.]net/x sub.example.com ok.example 192.0.2.1";
    expect(violations(text)).toEqual(["8.8.8.8", "10.0.0.1", "gmail.com", "evil.net", "sub.example.com"]);
  });

  it("uses the company mail domain for every user", () => {
    for (const user of env.users) expect(user.email).toBe(`${user.id}@northwind-labs.example`);
  });
});

describe("consistency", () => {
  const userIds = new Set(env.users.map((u) => u.id));
  const hostIds = new Set(env.hosts.map((h) => h.id));
  const ips = new Set(env.intel.ips.map((i) => i.ip));

  it("has about 40 users and hosts with unique IDs", () => {
    expect(env.users).toHaveLength(40);
    expect(env.hosts).toHaveLength(43);
    const lists = { users: env.users, hosts: env.hosts, rules: env.mailRules, messages: env.messages, shares: env.shares, sessions: env.sessions };
    for (const [name, list] of Object.entries(lists)) expect(new Set(list.map((r) => r.id)).size, name).toBe(list.length);
  });

  it("has no dangling references in the seed", () => {
    const users = [
      ...env.users.flatMap((u) => u.manager ?? []), ...env.hosts.flatMap((h) => h.owner ?? []),
      ...env.messages.flatMap((m) => m.recipients), ...[...env.sessions, ...env.mailRules, ...env.travel].map((r) => r.userId),
    ];
    expect(users.filter((id) => !userIds.has(id))).toEqual([]);
    expect([...env.processes, ...env.shares].filter((r) => !hostIds.has(r.hostId))).toEqual([]);
    expect(env.sessions.filter((s) => !ips.has(s.ip))).toEqual([]);
  });

  it.each(incidents)("$id refers only to entities in the seed", (incident) => {
    const known: Record<string, Set<string>> = {
      user: userIds, host: hostIds, server: hostIds, ip: ips,
      share: new Set(env.shares.map((s) => s.id)), messageId: new Set(env.messages.map((m) => m.id)),
      ruleId: new Set(env.mailRules.map((r) => r.id)), processId: new Set(env.processes.map((p) => p.id)),
    };
    const missing = incident.events.flatMap((e) =>
      Object.entries(e.fields).filter(([k, v]) => known[k] && !known[k].has(String(v))).map(([k, v]) => `${e.id} ${k}=${v}`),
    );
    expect(missing).toEqual([]);
    const entities = incident.alerts.flatMap((a) => a.entities);
    expect(entities.filter((e) => !userIds.has(e) && !hostIds.has(e) && !ips.has(e))).toEqual([]);
  });

  it.each(incidents)("$id is in time order and not after the fixed now", (incident) => {
    const times = incident.events.map((e) => Date.parse(e.time));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(Math.max(...times, Date.parse(incident.createdAt))).toBeLessThanOrEqual(Date.parse(env.now));
  });

  it("agrees between log events and the seed", () => {
    const field = (incident: number, id: string, name: string) =>
      incidents[incident]!.events.find((e) => e.id === id)!.fields[name];
    expect(env.mailRules.find((r) => r.id === "rule-3107")?.forwardTo).toBe(field(0, "ev-mail-110", "forwardTo"));
    expect(env.messages.find((m) => m.id === "msg-7781")?.recipients).toHaveLength(Number(field(1, "ev-mail-201", "recipientCount")));
    for (const e of incidents.flatMap((i) => i.events).filter((e) => e.type === "ip_reputation")) {
      expect(env.intel.ips.find((i) => i.ip === e.fields.ip)?.reputation).toBe(e.fields.reputation);
    }
  });

  it("starts with INC-1001 only", () => {
    expect(incidents.filter((i) => i.startHere).map((i) => i.id)).toEqual(["INC-1001"]);
  });
});

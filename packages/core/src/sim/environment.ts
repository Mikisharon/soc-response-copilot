// The simulated company: data/environment.json, copied into each visitor's session.
import { z } from "zod";
import type { DomainInfo, Host, IpInfo, User } from "../contracts";
import type { PolicyTargets } from "../policy";

const id = z.string().min(1);
const time = z.iso.datetime();
const reputation = z.enum(["malicious", "suspicious", "unknown", "benign"]);

const user: z.ZodType<User> = z.strictObject({
  id,
  name: z.string(),
  email: z.email(),
  department: z.string(),
  title: z.string(),
  vip: z.boolean(),
  manager: z.string().nullable(),
  mfaDevices: z.array(z.string()),
  enabled: z.boolean(),
});

const host: z.ZodType<Host> = z.strictObject({
  id,
  hostname: z.string(),
  owner: z.string().nullable(),
  role: z.enum(["workstation", "server"]),
  os: z.string(),
  isolated: z.boolean(),
  edrHealthy: z.boolean(),
});

const ipInfo: z.ZodType<IpInfo> = z.strictObject({
  ip: z.ipv4(),
  asn: z.string(),
  org: z.string(),
  country: z.string(),
  city: z.string(),
  reputation,
  tags: z.array(z.string()),
});

const domainInfo: z.ZodType<DomainInfo> = z.strictObject({
  domain: z.string(),
  reputation,
  registeredDaysAgo: z.number().int().nonnegative().nullable(),
  tags: z.array(z.string()),
});

const environmentSchema = z.strictObject({
  now: time, // fixed clock, so recordings never go stale
  // IdP
  users: z.array(user),
  sessions: z.array(z.strictObject({ id, userId: id, ip: z.ipv4(), startedAt: time, active: z.boolean() })),
  pendingResets: z.array(id), // users who must set a new password and re-register MFA
  // Mail. Message subjects are attacker-written, so they exist only in log events, where they are marked untrusted.
  mailRules: z.array(
    z.strictObject({ id, userId: id, forwardTo: z.string().nullable(), createdAt: time, removed: z.boolean() }),
  ),
  messages: z.array(
    z.strictObject({ id, sender: z.email(), recipients: z.array(id), receivedAt: time, purged: z.boolean() }),
  ),
  blockedDomains: z.array(z.string()),
  // EDR
  hosts: z.array(host),
  processes: z.array(
    z.strictObject({ id, hostId: id, name: z.string(), startedAt: time, status: z.enum(["running", "quarantined"]) }),
  ),
  // File server
  shares: z.array(z.strictObject({ id, hostId: id, readOnly: z.boolean() })),
  // Firewall
  blockedIps: z.array(z.ipv4()),
  // HR (department and manager are on the user)
  travel: z.array(z.strictObject({ userId: id, city: z.string(), from: z.iso.date(), to: z.iso.date(), reason: z.string() })),
  // Threat intel
  intel: z.strictObject({
    ips: z.array(ipInfo),
    domains: z.array(domainInfo),
  }),
  // Case history
  priorIncidents: z.array(z.strictObject({ id, entity: id, time })),
});
export type Environment = z.infer<typeof environmentSchema>;

export function parseEnvironment(json: string): Environment {
  const result = environmentSchema.safeParse(JSON.parse(json));
  if (!result.success) throw new Error(`Invalid data/environment.json:\n${z.prettifyError(result.error)}`);
  return result.data;
}

/** What the policy gate needs to know about the current state: which targets exist, and who owns them. */
export function policyTargets(state: Environment): PolicyTargets {
  return {
    users: state.users,
    hosts: state.hosts,
    resources: [
      ...state.mailRules.map((r) => ({ param: "rule_id", id: r.id, belongsTo: r.userId })),
      ...state.messages.map((m) => ({ param: "message_id", id: m.id })),
      ...state.processes.map((p) => ({ param: "process_id", id: p.id, belongsTo: p.hostId })),
      ...state.shares.map((s) => ({ param: "share_id", id: s.id })),
    ],
  };
}

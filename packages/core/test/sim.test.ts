import { describe, expect, it } from "vitest";
import { edr, fileserver, firewall, hr, idp, intel, mail, SimError, undo, type Environment, type WriteResult } from "../src";
import { loadEnvironment, loadIncident } from "./helpers";

const seed = loadEnvironment();
type Write = (state: Environment) => WriteResult;

const reversible: [string, Write, (s: Environment) => unknown, unknown][] = [
  ["disable account", (s) => idp.disableAccount(s, "avi.mizrahi"), (s) => idp.getUser(s, "avi.mizrahi")?.enabled, false],
  ["reset credentials", (s) => idp.resetCredentials(s, "noa.cohen"),
    (s) => [idp.getUser(s, "noa.cohen")?.mfaDevices, s.pendingResets], [[], ["noa.cohen"]]],
  ["remove mailbox rule", (s) => mail.removeRule(s, "noa.cohen", "rule-3107"),
    (s) => mail.getMailboxRules(s, "noa.cohen").map((r) => r.id), ["rule-2388"]],
  ["block domain", (s) => mail.blockDomain(s, "Share-Portal.test"), (s) => mail.isDomainBlocked(s, "share-portal.test"), true],
  ["isolate host", (s) => edr.isolateHost(s, "LT-0231"), (s) => edr.getHost(s, "LT-0231")?.isolated, true],
  ["share read-only", (s) => fileserver.setReadOnly(s, "hr-share"), (s) => fileserver.getShare(s, "hr-share")?.readOnly, true],
  ["block IP", (s) => firewall.blockIp(s, "203.0.113.45"), (s) => firewall.isIpBlocked(s, "203.0.113.45"), true],
];

describe("reversible writes", () => {
  it.each(reversible)("%s: changes state, undoes fully, leaves the input untouched", (_, write, read, after) => {
    const before = structuredClone(seed);
    const result = write(seed);
    expect(read(result.state)).toEqual(after);
    expect(seed).toEqual(before);
    // Tokens are stored in D1, so they must survive a JSON round trip.
    expect(undo(result.state, JSON.parse(JSON.stringify(result.undo)))).toEqual(seed);
  });

  it.each(reversible)("%s twice: undoing the second keeps the first", (_, write, read, after) => {
    const second = write(write(seed).state);
    expect(read(undo(second.state, second.undo!))).toEqual(after);
  });

  it("undo keeps unrelated later changes to the same record", () => {
    const disabled = idp.disableAccount(seed, "noa.cohen");
    const reset = idp.resetCredentials(disabled.state, "noa.cohen");
    expect(idp.getUser(undo(reset.state, disabled.undo!), "noa.cohen")).toMatchObject({ enabled: true, mfaDevices: [] });
  });

  it("has an opposite for every switch", () => {
    const pairs: [Write, Write][] = [
      [(s) => idp.disableAccount(s, "noa.cohen"), (s) => idp.enableAccount(s, "noa.cohen")],
      [(s) => mail.removeRule(s, "noa.cohen", "rule-3107"), (s) => mail.restoreRule(s, "noa.cohen", "rule-3107")],
      [(s) => mail.blockDomain(s, "a.test"), (s) => mail.unblockDomain(s, "a.test")],
      [(s) => edr.isolateHost(s, "LT-0231"), (s) => edr.releaseHost(s, "LT-0231")],
      [(s) => fileserver.setReadOnly(s, "hr-share"), (s) => fileserver.setReadWrite(s, "hr-share")],
      [(s) => firewall.blockIp(s, "192.0.2.77"), (s) => firewall.unblockIp(s, "192.0.2.77")],
    ];
    for (const [on, off] of pairs) expect(off(on(seed).state).state).toEqual(seed);
  });
});

describe("writes that can't be fully undone", () => {
  it("revoking sessions ends only that user's sessions, and undo doesn't reopen them", () => {
    const result = idp.revokeSessions(seed, "noa.cohen");
    expect(idp.getActiveSessions(seed, "noa.cohen")).toHaveLength(2);
    expect(idp.getActiveSessions(result.state, "noa.cohen")).toEqual([]);
    expect(idp.getActiveSessions(result.state, "avi.mizrahi")).toHaveLength(2);
    expect(idp.getActiveSessions(undo(result.state, result.undo!), "noa.cohen")).toEqual([]);
    expect(result.undo?.sideEffect).toContain("sign in again");
  });

  it("purging a message and killing a process return no undo token", () => {
    const purge = mail.purgeMessage(seed, "msg-7781");
    expect(purge.undo).toBeNull();
    expect(mail.getMessage(purge.state, "msg-7781")?.purged).toBe(true);
    expect(mail.getMessage(seed, "msg-7781")?.purged).toBe(false);

    const kill = edr.killProcess(seed, "LT-0231", "4412");
    expect(kill.undo).toBeNull();
    expect(kill.state.processes.filter((p) => p.status === "quarantined").map((p) => p.id)).toEqual(["4412"]);
  });
});

it.each<[string, Write]>([
  ["user", (s) => idp.revokeSessions(s, "nobody")],
  ["account", (s) => idp.disableAccount(s, "nobody")],
  ["rule of another user", (s) => mail.removeRule(s, "uri.katzir", "rule-3107")],
  ["message", (s) => mail.purgeMessage(s, "msg-0")],
  ["host", (s) => edr.isolateHost(s, "LT-9999")],
  ["process on another host", (s) => edr.killProcess(s, "WS-HR-07", "4412")],
  ["share", (s) => fileserver.setReadOnly(s, "no-share")],
])("rejects a write to a missing %s", (_, write) => {
  expect(() => write(seed)).toThrow(SimError);
});

describe("reads", () => {
  it("returns null for missing records instead of guessing", () => {
    expect(idp.getUser(seed, "nobody")).toBeNull();
    expect(edr.getHost(seed, "LT-9999")).toBeNull();
    expect(hr.getEmployee(seed, "nobody")).toBeNull();
    expect(intel.lookupIp(seed, "192.0.2.200")).toBeNull();
    expect(intel.lookupDomain(seed, "never-seen.test")).toBeNull();
  });

  it("returns what the agents need for the scenarios", () => {
    expect(idp.getUser(seed, "yael.bendavid")?.vip).toBe(true);
    expect(hr.getTravelNotices(seed, "yael.bendavid")).toMatchObject([{ city: "Lisbon", from: "2026-11-30", to: "2026-12-03" }]);
    expect(hr.getEmployee(seed, "noa.cohen")?.manager).toBe("eitan.gold");
    expect(intel.lookupIp(seed, "198.51.100.23")?.reputation).toBe("malicious");
    expect(edr.getHostsOwnedBy(seed, "avi.mizrahi").map((h) => h.id)).toEqual(["WS-HR-07"]);
    expect(edr.getProcesses(seed, "LT-0231").map((p) => p.id)).toContain("4412");
  });

  it("reads log records per entity", () => {
    const ids = (events: { id: string }[]) => events.map((e) => e.id);
    const bec = loadIncident("INC-1001").events;
    const malware = loadIncident("INC-1002").events;
    const ransomware = loadIncident("INC-1003").events;
    expect(ids(idp.getSignIns(bec, "noa.cohen"))).toEqual(["ev-idp-101", "ev-idp-108"]);
    expect(idp.getMfaEvents(bec, "noa.cohen")).toHaveLength(6);
    expect(ids(mail.getGatewayVerdicts(malware, "msg-7781"))).toEqual(["ev-mail-206"]);
    expect(ids(edr.getProcessAlerts(malware, "LT-0231"))).toEqual(["ev-edr-202", "ev-edr-203"]);
    expect(ids(edr.getConnections(malware, "LT-0231"))).toContain("ev-edr-204");
    expect(ids(fileserver.getFileActivity(ransomware, "hr-share"))).toEqual(["ev-fs-307", "ev-fs-301", "ev-fs-302"]);
  });
});

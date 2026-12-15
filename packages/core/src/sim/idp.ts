// Identity provider
import type { LogEvent, User } from "../contracts";
import type { Environment } from "./environment";
import { eventsFor } from "./events";
import { setMember, SimError, updateRecord, type WriteResult } from "./write";

export const getUser = (state: Environment, userId: string): User | null =>
  state.users.find((u) => u.id === userId) ?? null;

export const getActiveSessions = (state: Environment, userId: string): Environment["sessions"] =>
  state.sessions.filter((s) => s.userId === userId && s.active);

export const getSignIns = (events: LogEvent[], userId: string): LogEvent[] =>
  eventsFor(events, "idp", "user", userId, ["signin"]);

export const getMfaEvents = (events: LogEvent[], userId: string): LogEvent[] =>
  eventsFor(events, "idp", "user", userId, ["mfa_push"]);

/** Ended sessions are never reopened by an undo: one of them may be the attacker's. */
export function revokeSessions(state: Environment, userId: string): WriteResult {
  if (!getUser(state, userId)) throw new SimError(`User "${userId}" does not exist`);
  return {
    state: { ...state, sessions: state.sessions.map((s) => (s.userId === userId ? { ...s, active: false } : s)) },
    undo: { changes: [], sideEffect: "Ended sessions are not restored; the user must sign in again." },
  };
}

/** Requires a new password and removes all MFA devices until the user registers again. */
export function resetCredentials(state: Environment, userId: string): WriteResult {
  const devices = updateRecord(state, "users", userId, { mfaDevices: [] });
  const reset = setMember(devices.state, "pendingResets", userId, true);
  return {
    state: reset.state,
    undo: {
      changes: [...devices.undo.changes, ...reset.undo.changes],
      sideEffect: "The previous password and MFA devices are valid again.",
    },
  };
}

export const disableAccount = (state: Environment, userId: string): WriteResult =>
  updateRecord(state, "users", userId, { enabled: false });

export const enableAccount = (state: Environment, userId: string): WriteResult =>
  updateRecord(state, "users", userId, { enabled: true });

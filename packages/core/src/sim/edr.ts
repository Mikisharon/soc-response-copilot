// Endpoint detection and response
import type { Host, LogEvent } from "../contracts";
import type { Environment } from "./environment";
import { eventsFor } from "./events";
import { SimError, updateRecord, type WriteResult } from "./write";

export const getHost = (state: Environment, hostId: string): Host | null =>
  state.hosts.find((h) => h.id === hostId) ?? null;

export const getHostsOwnedBy = (state: Environment, userId: string): Host[] =>
  state.hosts.filter((h) => h.owner === userId);

export const getProcesses = (state: Environment, hostId: string): Environment["processes"] =>
  state.processes.filter((p) => p.hostId === hostId);

export const getConnections = (events: LogEvent[], hostId: string): LogEvent[] =>
  eventsFor(events, "edr", "host", hostId, ["network_connection"]);

export const getProcessAlerts = (events: LogEvent[], hostId: string): LogEvent[] =>
  eventsFor(events, "edr", "host", hostId, ["process_alert"]);

export const isolateHost = (state: Environment, hostId: string): WriteResult =>
  updateRecord(state, "hosts", hostId, { isolated: true });

export const releaseHost = (state: Environment, hostId: string): WriteResult =>
  updateRecord(state, "hosts", hostId, { isolated: false });

/** Terminates the process and quarantines its file. Irreversible. Process IDs are only unique per host. */
export function killProcess(state: Environment, hostId: string, processId: string): WriteResult {
  const target = state.processes.find((p) => p.hostId === hostId && p.id === processId);
  if (!target) throw new SimError(`Process ${processId} does not exist on ${hostId}`);
  return {
    state: {
      ...state,
      processes: state.processes.map((p) => (p === target ? { ...p, status: "quarantined" as const } : p)),
    },
    undo: null,
  };
}

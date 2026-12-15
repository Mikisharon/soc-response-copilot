// Shared plumbing for the write functions. State is never mutated; undo tokens are plain JSON so they can be stored.
import type { Environment } from "./environment";

type RecordCollection = "users" | "hosts" | "mailRules" | "shares";
type ListName = "pendingResets" | "blockedDomains" | "blockedIps";

type Change =
  | { kind: "record"; collection: RecordCollection; id: string; before: Record<string, unknown> }
  | { kind: "member"; list: ListName; value: string; present: boolean };

export interface UndoToken {
  /** Previous values of exactly what the write changed, so later unrelated changes survive an undo. */
  changes: Change[];
  /** What undoing can't restore, for the audit log. */
  sideEffect: string | null;
}

export interface WriteResult {
  state: Environment;
  /** null = irreversible */
  undo: UndoToken | null;
}

/** A write that can't be carried out, e.g. because the target doesn't exist. */
export class SimError extends Error {}

export function updateRecord<K extends RecordCollection>(
  state: Environment,
  collection: K,
  id: string,
  fields: Partial<Environment[K][number]>,
): { state: Environment; undo: UndoToken } {
  const records: { id: string }[] = state[collection];
  const current = records.find((r) => r.id === id);
  if (!current) throw new SimError(`"${id}" does not exist in ${collection}`);
  const before = Object.fromEntries(Object.entries(current).filter(([key]) => key in fields));
  return {
    state: { ...state, [collection]: records.map((r) => (r === current ? { ...r, ...fields } : r)) },
    undo: { changes: [{ kind: "record", collection, id, before }], sideEffect: null },
  };
}

export function setMember(
  state: Environment,
  list: ListName,
  value: string,
  present: boolean,
): { state: Environment; undo: UndoToken } {
  const wasPresent = state[list].includes(value);
  const others = state[list].filter((v) => v !== value);
  return {
    state: wasPresent === present ? state : { ...state, [list]: present ? [...others, value] : others },
    undo: { changes: [{ kind: "member", list, value, present: wasPresent }], sideEffect: null },
  };
}

export function undo(state: Environment, token: UndoToken): Environment {
  return token.changes.reduce(
    (current, change) =>
      change.kind === "record"
        ? updateRecord(current, change.collection, change.id, change.before).state
        : setMember(current, change.list, change.value, change.present).state,
    state,
  );
}

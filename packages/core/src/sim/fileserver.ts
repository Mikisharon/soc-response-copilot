// File server
import type { LogEvent } from "../contracts";
import type { Environment } from "./environment";
import { eventsFor } from "./events";
import { updateRecord, type WriteResult } from "./write";

export const getShare = (state: Environment, shareId: string): Environment["shares"][number] | null =>
  state.shares.find((s) => s.id === shareId) ?? null;

export const getFileActivity = (events: LogEvent[], shareId: string): LogEvent[] =>
  eventsFor(events, "fileserver", "share", shareId);

export const setReadOnly = (state: Environment, shareId: string): WriteResult =>
  updateRecord(state, "shares", shareId, { readOnly: true });

export const setReadWrite = (state: Environment, shareId: string): WriteResult =>
  updateRecord(state, "shares", shareId, { readOnly: false });

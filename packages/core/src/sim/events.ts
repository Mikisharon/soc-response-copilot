import type { LogEvent, SourceSystem } from "../contracts";

/** Log records of one system that concern one entity, e.g. eventsFor(events, "idp", "user", "noa.cohen"). */
export const eventsFor = (
  events: LogEvent[],
  source: SourceSystem,
  field: string,
  value: string,
  types?: string[],
): LogEvent[] =>
  events.filter((e) => e.source === source && e.fields[field] === value && (!types || types.includes(e.type)));

// Mail system and gateway
import type { LogEvent } from "../contracts";
import type { Environment } from "./environment";
import { eventsFor } from "./events";
import { setMember, SimError, updateRecord, type WriteResult } from "./write";

export const getMessage = (state: Environment, messageId: string): Environment["messages"][number] | null =>
  state.messages.find((m) => m.id === messageId) ?? null;

export const getMailboxRules = (state: Environment, userId: string): Environment["mailRules"] =>
  state.mailRules.filter((r) => r.userId === userId && !r.removed);

export const getGatewayVerdicts = (events: LogEvent[], messageId: string): LogEvent[] =>
  eventsFor(events, "mail", "messageId", messageId, ["gateway_verdict"]);

export const isDomainBlocked = (state: Environment, domain: string): boolean =>
  state.blockedDomains.includes(domain.toLowerCase());

const setRuleRemoved = (state: Environment, userId: string, ruleId: string, removed: boolean): WriteResult => {
  if (!state.mailRules.some((r) => r.id === ruleId && r.userId === userId)) {
    throw new SimError(`Mailbox rule "${ruleId}" does not exist for ${userId}`);
  }
  return updateRecord(state, "mailRules", ruleId, { removed });
};

export const removeRule = (state: Environment, userId: string, ruleId: string): WriteResult =>
  setRuleRemoved(state, userId, ruleId, true);

export const restoreRule = (state: Environment, userId: string, ruleId: string): WriteResult =>
  setRuleRemoved(state, userId, ruleId, false);

export const blockDomain = (state: Environment, domain: string): WriteResult =>
  setMember(state, "blockedDomains", domain.toLowerCase(), true);

export const unblockDomain = (state: Environment, domain: string): WriteResult =>
  setMember(state, "blockedDomains", domain.toLowerCase(), false);

/** Irreversible. */
export function purgeMessage(state: Environment, messageId: string): WriteResult {
  if (!getMessage(state, messageId)) throw new SimError(`Message "${messageId}" does not exist`);
  return {
    state: { ...state, messages: state.messages.map((m) => (m.id === messageId ? { ...m, purged: true } : m)) },
    undo: null,
  };
}

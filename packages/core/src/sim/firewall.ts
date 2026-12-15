// Firewall
import type { Environment } from "./environment";
import { setMember, type WriteResult } from "./write";

export const isIpBlocked = (state: Environment, ip: string): boolean => state.blockedIps.includes(ip);

export const blockIp = (state: Environment, ip: string): WriteResult => setMember(state, "blockedIps", ip, true);

export const unblockIp = (state: Environment, ip: string): WriteResult => setMember(state, "blockedIps", ip, false);

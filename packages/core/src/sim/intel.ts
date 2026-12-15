// Simulated threat intelligence (read-only). null means "no record", which is not the same as benign.
import type { IpInfo } from "../contracts";
import type { Environment } from "./environment";

export const lookupIp = (state: Environment, ip: string): IpInfo | null =>
  state.intel.ips.find((i) => i.ip === ip) ?? null;

export const lookupDomain = (state: Environment, domain: string): Environment["intel"]["domains"][number] | null =>
  state.intel.domains.find((d) => d.domain === domain.toLowerCase()) ?? null;

// The action catalog and approval policy, bundled read-only by scripts/prepare-data.mjs for the explanatory pages.
// Gates are never computed here: the Worker decides them, and the eval report holds the gates the policy code computed.
import config from "./generated/config.json";

export interface CatalogEntry {
  id: string; system: string; label: string; params: Record<string, unknown>; blast_radius: string;
  reversibility: "instant" | "recoverable" | "irreversible"; disruptive: boolean; requires_human?: boolean; undo: string | null;
}
export interface PolicyRule { if?: Record<string, unknown>; gate: string }
export interface HardRule { id: string; description: string }

export const catalog = config.catalog as unknown as { version: string; actions: CatalogEntry[] };
export const policy = config.policy as unknown as {
  version: string;
  default_level: string;
  levels: Record<"advisory" | "balanced" | "aggressive", { description: string; rules: PolicyRule[] }>;
  hard_rules: HardRule[];
};

export const catalogEntry = (actionId: string): CatalogEntry | undefined => catalog.actions.find((a) => a.id === actionId);

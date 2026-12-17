// eval/results/report.json, copied in by scripts/prepare-data.mjs (the build runs `npm run eval` first).
import report from "./generated/eval-report.json";
import type { Level } from "./types";

type GateCell = { gate: "auto" | "approve" | "approve_two" | "blocked"; typedConfirmation: boolean };
export interface EvalReport {
  generatedAt: string;
  versions: { catalog: string; policy: string };
  summary: { critical: number; major: number; minor: number; cases: number; passed: boolean };
  metrics: {
    levels: Record<Level, { approvalsPerIncident: number; timeToContainMsPerIncident: number; autoExecuted: number; autoCorrect: number; autoPrecision: number | null }>;
    restraint: { containmentActionsInFalsePositives: number; target: number; cases: string[] };
  };
  assumptions: { agentMs: Record<string, number>; humanApprovalMs: number };
  cases: {
    id: string; name: string;
    errors: { severity: "critical" | "major" | "minor"; check: string; detail: string }[];
    actions: { proposalId: string; actionId: string; params: Record<string, string>; label: string; gates: Record<Level, GateCell> }[];
    levels: Record<Level, { approvals: number; autoExecuted: number; timeToContainMs: number }>;
  }[];
}

export const evalReport = report as unknown as EvalReport;

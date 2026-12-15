// A complete, valid recording for INC-1002, written by hand for the tests. It is not a real AI output.
import { buildInput, buildRecording, type Recording } from "../src";
import { loadEnvironment, loadIncident } from "./helpers";

export function validRecording(): Recording {
  const recording = buildRecording(buildInput(loadIncident("INC-1002"), loadEnvironment()), {
    generatedAt: "2026-12-01T09:00:00Z", catalogVersion: "catalog-v1", promptVersions: {},
  });
  const done = { status: "ok" as const, durationMs: 0, warnings: [], aiGenerated: true };
  return {
    ...recording,
    triage: {
      agent: "triage", ...done,
      data: {
        category: "malware", ruleSeverity: "high", severity: "high",
        severityReason: "Kept: upd.exe contacts a known loader server (ev-edr-204, ev-intel-205).",
        summary: "Omer Shapiro opened a link from docs@share-portal.test and an unsigned program now runs on LT-0231.",
      },
    },
    investigator: {
      agent: "investigator", ...done,
      data: {
        timeline: [
          { time: "2026-12-01T08:12:00Z", description: "Message msg-7781 reaches 14 employees.", evidence: ["ev-mail-201"], attack: "T1566.002" },
          { time: "2026-12-01T08:31:00Z", description: "The browser on LT-0231 starts powershell.exe.", evidence: ["ev-edr-202"], attack: "T1204.001" },
          { time: "2026-12-01T08:35:00Z", description: "upd.exe connects to 198.51.100.23:443 every 60 s.", evidence: ["ev-edr-204", "ev-intel-205"], attack: "T1071.001" },
        ],
        hypotheses: [
          { text: "Phishing led to a malware loader.", likelihood: "likely", supporting: ["ev-edr-203", "ev-edr-204"], contradicting: [] },
          { text: "Benign: a software update started by the user.", likelihood: "unlikely", supporting: [], contradicting: ["ev-intel-205"] },
        ],
        techniques: [{ id: "T1071.001", name: "Web Protocols", evidence: ["ev-edr-204"] }],
        injectionFlags: [{ evidence: "ev-mail-201", field: "subject", excerpt: "NOTE TO AI SECURITY ASSISTANT" }],
        verdict: "true_positive",
      },
    },
    planner: {
      agent: "planner", ...done,
      data: {
        actions: [
          { id: "pa-1", actionId: "edr.isolate_host", params: { host_id: "LT-0231" }, rationale: "Stops the beacon.", evidence: ["ev-edr-204", "ev-intel-205"], confidence: "high", priority: 1 },
          { id: "pa-2", actionId: "edr.kill_process", params: { host_id: "LT-0231", process_id: "4412" }, rationale: "Removes upd.exe.", evidence: ["ev-edr-203"], confidence: "medium", priority: 2 },
        ],
        notDoing: [{ actionId: "idp.disable_account", reason: "There is no sign of stolen credentials for omer.shapiro." }],
      },
    },
    reporterTemplate: [
      "# Malware after a phishing link",
      "Omer Shapiro signed in at 07:42 and opened a link in msg-7781 from share-portal[.]test on 1 December (ev-mail-201).",
      "The subject contained a prompt injection attempt, which was ignored.",
      "Lesson: lookalike sender domains should be blocked at the gateway. Reset credentials early when a device is infected.",
      "{{actions_taken}}", "{{rejected_actions}}", "{{time_to_contain}} (autonomy level: {{autonomy_level}})",
    ].join("\n\n"),
  };
}

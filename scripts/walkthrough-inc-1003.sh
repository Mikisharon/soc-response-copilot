#!/usr/bin/env bash
# Walks INC-1003 (ransomware on the HR file share) end to end against a running Worker, including a
# two-person approval. Usage: scripts/walkthrough-inc-1003.sh [api-url]   (default http://localhost:8787)
# Needs curl and node (node only pretty-prints the JSON).
set -euo pipefail
API="${1:-http://localhost:8787}"
show() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const f=new Function("r","return "+process.argv[1]);console.log(JSON.stringify(f(JSON.parse(s)),null,2))})' "$1"; }
post() { curl -sS -X POST "$API$1" -H "Content-Type: application/json" -H "X-Session-Id: $SID" -d "${2:-{\}}"; }
get()  { curl -sS "$API$1" -H "X-Session-Id: $SID"; }
step() { printf '\n== %s\n' "$1"; }

step "Health"
curl -sS "$API/api/health"; echo

step "New session (own copy of the company)"
SID=$(curl -sS -X POST "$API/api/session" | node -pe 'JSON.parse(require("fs").readFileSync(0)).sessionId')
echo "session $SID"

step "Investigate INC-1003 (agent results stream in, one JSON line each; fast=1 skips the pauses)"
post "/api/incidents/INC-1003/investigate?fast=1" | node -e '
  require("readline").createInterface({input:process.stdin}).on("line",l=>{const m=JSON.parse(l);
  console.log(m.type==="agent" ? `  ${m.result.agent}: ${m.result.status}` : `  done: severity ${m.incident.severity}`)})'

step "Proposed actions and their server-side gates (balanced)"
get "/api/incidents/INC-1003" | show 'r.actions.map(a=>`${a.id}  ${a.actionId} ${JSON.stringify(a.params)}  gate=${a.decision.gate}  ${a.status}`)'
ACTIONS=$(get "/api/incidents/INC-1003")
id_of() { node -pe 'JSON.parse(process.argv[1]).actions.find(a=>a.actionId===process.argv[2]).id' "$ACTIONS" "$1"; }
SHARE=$(id_of fs.enable_readonly); ISOLATE=$(id_of edr.isolate_host); RESET=$(id_of idp.reset_credentials)

step "Two-person approval: analyst approves the read-only switch on hr-share (waits for the lead)"
post "/api/actions/$SHARE/decision" '{"decision":"approve","role":"analyst"}' | show '[r.action.status, r.events.map(e=>e.detail)]'

step "Same role again is refused"
post "/api/actions/$SHARE/decision" '{"decision":"approve","role":"analyst"}' | show 'r'

step "Lead approves: both roles have approved, so it executes"
post "/api/actions/$SHARE/decision" '{"decision":"approve","role":"lead"}' | show '[r.action.status, r.events.map(e=>`${e.type} by ${e.actor}: ${e.detail}`)]'

step "Rejecting the credential reset is refused: it already ran automatically at balanced"
post "/api/actions/$RESET/decision" '{"decision":"reject","role":"lead","reason":"Handled by the HR offboarding process"}' | show 'r.error ?? r.action.status'

step "Switch to aggressive: pending actions are re-gated on the server; isolating WS-HR-07 now runs automatically"
post "/api/autonomy" '{"level":"aggressive","role":"lead"}' | show '({level:r.level, changes:r.changes, events:r.events.map(e=>`${e.type} by ${e.actor}: ${e.detail}`)})'

step "Undo the isolation (instant), then check the host"
post "/api/actions/$ISOLATE/undo" '{"role":"lead"}' | show 'r.events.map(e=>`${e.type}: ${e.detail}`)'
get "/api/incidents/INC-1003" | show 'r.entities.hosts.filter(h=>h.id==="WS-HR-07").map(h=>({id:h.id,isolated:h.isolated}))'

step "Audit log for INC-1003"
get "/api/audit?incident=INC-1003" | show 'r.events.map(e=>`${e.id.padEnd(6)} ${e.actor.padEnd(8)} ${e.type.padEnd(16)} ${e.detail}`)'

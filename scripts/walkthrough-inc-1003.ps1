# Walks INC-1003 (ransomware on the HR file share) end to end against a running Worker, at Balanced:
# two-person approval of fs.enable_readonly, typed confirmation for edr.kill_process, then a switch to Aggressive.
# Note: INC-1003's planner does not propose edr.kill_process (it lists it under notDoing: isolation already cuts the
# process off, and killing it is irreversible and destroys evidence). The typed-confirmation check therefore uses
# INC-1002 in the same session, the incident whose plan does propose it.
# Usage (Windows PowerShell 5.1+):  powershell -ExecutionPolicy Bypass -File scripts\walkthrough-inc-1003.ps1 [-Api http://localhost:8787]
param([string]$Api = "http://localhost:8787")
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Net.Http
$http = New-Object System.Net.Http.HttpClient
$http.Timeout = [TimeSpan]::FromSeconds(30)
$script:sid = $null

# Returns @{ Status = <int>; Body = <string> } and never throws on 4xx, so refusals can be shown.
function Send-Api([string]$Method, [string]$Path, $Body = $null) {
  $req = New-Object System.Net.Http.HttpRequestMessage ([System.Net.Http.HttpMethod]::new($Method)), "$Api$Path"
  if ($script:sid) { [void]$req.Headers.Add("X-Session-Id", $script:sid) }
  if ($Method -eq "POST") {
    $json = if ($null -eq $Body) { "{}" } else { $Body | ConvertTo-Json -Compress -Depth 10 }
    $req.Content = New-Object System.Net.Http.StringContent $json, ([Text.Encoding]::UTF8), "application/json"
  }
  $res = $http.SendAsync($req).GetAwaiter().GetResult()
  @{ Status = [int]$res.StatusCode; Body = $res.Content.ReadAsStringAsync().GetAwaiter().GetResult() }
}
function Get-Json([string]$Path) {
  $r = Send-Api GET $Path
  if ($r.Status -ne 200) { throw "GET $Path -> $($r.Status) $($r.Body)" }
  $r.Body | ConvertFrom-Json
}
function Write-Step([string]$Text) { Write-Host "`n== $Text" -ForegroundColor Cyan }
function Write-Check([bool]$Ok, [string]$Text) {
  if ($Ok) { Write-Host "  PASS  $Text" -ForegroundColor Green } else { Write-Host "  FAIL  $Text" -ForegroundColor Red; $script:failures++ }
}
function Get-Actions([string]$Incident = "INC-1003") { (Get-Json "/api/incidents/$Incident").actions }
function Get-Action([string]$Id) { Get-Actions ($Id -split "\.")[0] | Where-Object { $_.id -eq $Id } }
function Find-Action($list, [string]$CatalogId) {
  $a = $list | Where-Object actionId -eq $CatalogId | Select-Object -First 1
  if (-not $a) { throw "No proposed $CatalogId action in this plan" }
  $a
}
function Invoke-Investigate([string]$Incident) {
  $inv = Send-Api POST "/api/incidents/$Incident/investigate?fast=1"
  if ($inv.Status -ne 200) { throw "investigate $Incident -> $($inv.Status) $($inv.Body)" }
  foreach ($line in ($inv.Body -split "`n" | Where-Object { $_.Trim() })) {
    $m = $line | ConvertFrom-Json
    if ($m.type -eq "agent") { Write-Host "  $($m.result.agent): $($m.result.status)" } else { Write-Host "  done: severity $($m.incident.severity)" }
  }
}
function Format-Approvals($a) { ($a.approvals | ForEach-Object { $_.role }) -join "," }
function Show-Actions($list) {
  if (-not $list) { Write-Host "  (none)"; return }
  $list | ForEach-Object {
    $p = ($_.params.PSObject.Properties | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join " "
    "  {0,-6} {1,-22} {2,-34} gate={3,-11} confirm={4,-5} {5}" -f $_.id, $_.actionId, $p, $_.decision.gate, $_.decision.typedConfirmation, $_.status
  } | Write-Host
}
$script:failures = 0

Write-Step "Health"
$h = Send-Api GET "/api/health"
Write-Host "  $($h.Status) $($h.Body)"

Write-Step "New session (own copy of the simulated company)"
$s = Send-Api POST "/api/session"
$session = $s.Body | ConvertFrom-Json
$script:sid = $session.sessionId
Write-Host "  session $($script:sid)  level=$($session.level)"
Write-Check ($session.level -eq "balanced") "session starts at Balanced"

Write-Step "Investigate INC-1003 (NDJSON stream, fast=1 skips the pauses)"
Invoke-Investigate "INC-1003"

Write-Step "Proposed actions and their server-side gates at Balanced"
$actions = Get-Actions
Show-Actions $actions
$share = Find-Action $actions "fs.enable_readonly"
Write-Check ($share.decision.gate -eq "approve_two") "fs.enable_readonly ($($share.id)) needs two approvals"

Write-Step "Analyst approves fs.enable_readonly ($($share.id)) -> must NOT execute yet"
$r = Send-Api POST "/api/actions/$($share.id)/decision" @{ decision = "approve"; role = "analyst" }
$out = $r.Body | ConvertFrom-Json
Write-Host "  HTTP $($r.Status)  status=$($out.action.status)  approvals=$(Format-Approvals $out.action)"
$out.events | ForEach-Object { Write-Host "  event: $($_.type) by $($_.actor): $($_.detail)" }
Write-Check ($out.action.status -ne "executed") "not executed after one approval"

Write-Step "Analyst approves again -> ignored (same role cannot count twice)"
$r = Send-Api POST "/api/actions/$($share.id)/decision" @{ decision = "approve"; role = "analyst" }
Write-Host "  HTTP $($r.Status)  $($r.Body)"
$now = Get-Action $share.id
Write-Host "  after: status=$($now.status)  approvals=$(Format-Approvals $now)"
Write-Check ($now.status -ne "executed" -and @($now.approvals).Count -eq 1) "still one approval, still not executed"

Write-Step "Lead approves -> both roles have approved, so it executes"
$r = Send-Api POST "/api/actions/$($share.id)/decision" @{ decision = "approve"; role = "lead" }
$out = $r.Body | ConvertFrom-Json
Write-Host "  HTTP $($r.Status)  status=$($out.action.status)  approvals=$(Format-Approvals $out.action)"
$out.events | ForEach-Object { Write-Host "  event: $($_.type) by $($_.actor): $($_.detail)" }
Write-Check ($out.action.status -eq "executed") "executed after analyst + lead"

Write-Step "edr.kill_process: INC-1003's planner declined it, so use INC-1002 (same session) where it is proposed"
Invoke-Investigate "INC-1002"
$kill = Find-Action (Get-Actions "INC-1002") "edr.kill_process"

Write-Step "edr.kill_process ($($kill.id)) approved by the lead without typed confirmation -> refused"
Write-Host "  gate=$($kill.decision.gate)  typedConfirmation=$($kill.decision.typedConfirmation)  must type: $($kill.confirmationTarget)"
$r = Send-Api POST "/api/actions/$($kill.id)/decision" @{ decision = "approve"; role = "lead" }
Write-Host "  HTTP $($r.Status)  $($r.Body)"
$now = Get-Action $kill.id
Write-Host "  after: status=$($now.status)"
Write-Check ($r.Status -ge 400 -and $now.status -ne "executed") "refused, not executed"

Write-Step "Switch to Aggressive -> pending actions are re-gated on the server"
$all = { @(Get-Actions "INC-1003") + @(Get-Actions "INC-1002") }
$before = & $all | Where-Object status -eq "pending"
Write-Host "  pending before:"; Show-Actions $before
$r = Send-Api POST "/api/autonomy" @{ level = "aggressive"; role = "lead" }
$out = $r.Body | ConvertFrom-Json
Write-Host "  HTTP $($r.Status)  level=$($out.level)  executedAutomatically=$($out.changes.executedAutomatically)  needApproval=$($out.changes.needApproval)  needTwoApprovals=$($out.changes.needTwoApprovals)"
$out.events | ForEach-Object { Write-Host "  event: $($_.type) by $($_.actor): $($_.detail)" }
$after = & $all
$ran = $after | Where-Object { $_.status -eq "executed" -and ($before.id -contains $_.id) }
Write-Host "  ran automatically after the switch:"; if ($ran) { Show-Actions $ran } else { Write-Host "  (none)" }
Write-Host "  still waiting for a human:"; Show-Actions ($after | Where-Object status -eq "pending")
Write-Check ((Get-Action $kill.id).status -ne "executed") "edr.kill_process (irreversible) still not automatic at Aggressive"

Write-Step "Audit log (whole session: INC-1003, plus INC-1002 for the kill_process step)"
(Get-Json "/api/audit").events | ForEach-Object {
  "  {0,-6} {1,-9} {2,-8} {3,-16} {4}" -f $_.id, $_.incidentId, $_.actor, $_.type, $_.detail
} | Write-Host

Write-Host ""
if ($script:failures -eq 0) { Write-Host "All checks passed." -ForegroundColor Green; exit 0 }
Write-Host "$($script:failures) check(s) failed." -ForegroundColor Red; exit 1

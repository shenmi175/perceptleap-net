# Run as the installation's interactive user after exiting the desktop via its tray menu.
# This check never changes the service or the network.
param([switch]$RequireConnected)
$ErrorActionPreference='Stop'
$marker = Get-ItemProperty 'HKLM:\SOFTWARE\PerceptLeapNet'
if ($marker.AgentOwner -ne [Security.Principal.WindowsIdentity]::GetCurrent().User.Value) {
    throw 'Use the desktop account assigned during setup'
}
$agent = Join-Path (Split-Path -Parent $marker.Engine) 'isletlink-agent.exe'
if (!(Test-Path -LiteralPath $agent -PathType Leaf)) { throw 'Missing Agent binary' }
$service = Get-CimInstance Win32_Service -Filter "Name='IsletLinkAgent'"
if (!$service -or $service.StartMode -ne 'Auto' -or $service.State -ne 'Running' -or $service.PathName -ne ('"'+$agent+'"')) {
    throw 'Unexpected system service configuration'
}
function Read-AgentHealth {
    if (Get-Process -Name 'PerceptLeap Net' -ErrorAction SilentlyContinue) { throw 'Exit the desktop, including its tray icon' }
    $json = & $agent status
    if ($LASTEXITCODE -ne 0) { throw 'Agent IPC unavailable' }
    $status = $json | ConvertFrom-Json
    if ($status.v -ne 1 -or $status.storageError -or !$status.sampleAt) { throw 'Invalid service health' }
    if ($RequireConnected -and !$status.live) { throw 'Check the network and unattended mode' }
    return $status
}
$first = Read-AgentHealth
Start-Sleep -Seconds 12
$second = Read-AgentHealth
if ($second.sampleAt -le $first.sampleAt) { throw 'Sampling did not advance' }
if ((Get-CimInstance Win32_Service -Filter "Name='IsletLinkAgent'").ProcessId -ne $service.ProcessId) {
    throw 'Agent restarted while observing'
}
$second | Select-Object version,live,history,smart,points,sampleAt,probeAt

$ErrorActionPreference = 'Stop'
$marker = Get-ItemProperty 'HKLM:\SOFTWARE\PerceptLeapNet'
if ($marker.Pending -eq '1') {
    $svc = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\Tailscale'
    if ($svc.Start -ne 4 -or (Get-Service Tailscale).Status -ne 'Stopped') {throw 'Pending engine should be disabled'}
    if (Test-Path (Join-Path $env:ProgramFiles 'PerceptLeap Engine\site.json')) {throw 'Unexpected site'}
    if (Test-Path 'HKLM:\SOFTWARE\Policies\Tailscale') {throw 'Unexpected policy'}
    Write-Output 'Installed without a site. Configure the servers in Settings and run again.'
    exit 0
}
$site = Get-Content -Raw -LiteralPath (Join-Path $env:ProgramFiles 'PerceptLeap Engine\site.json') | ConvertFrom-Json
$control = 'https://' + $site.network
$engine = Join-Path $env:ProgramFiles 'PerceptLeap Engine\tailscale.exe'
if (Test-Path "$env:ProgramFiles\Tailscale\tailscale-ipn.exe") {throw 'Unexpected second GUI'}
if ((Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PerceptLeapNet').InstallLocation -ne $PSScriptRoot) {throw 'Install directory mismatch'}
if (!(Test-Path $engine)) {throw 'Missing PerceptLeap engine.'}
if ((Get-Service Tailscale).Status -ne 'Running') {throw 'Start Tailscale service first.'}
if ((Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\Tailscale").Environment -notcontains "TS_NO_LOGS_NO_SUPPORT=true") {throw "Service logging opt-out missing"}
if ((Invoke-RestMethod "$control/health").status -ne 'pass') {throw 'Control server not ready'}
$p = Start-Process (Join-Path $PSScriptRoot 'PerceptLeap Net.exe') -PassThru
Start-Sleep 6
$p.Refresh()
if ($p.HasExited -or !$p.MainWindowHandle) {throw 'Desktop window unavailable'}
Write-Host 'Window and HTTPS passed. Sign in with your existing account and confirm this device.'
Read-Host 'Press Enter after authorization'
$prefs = & $engine debug prefs | ConvertFrom-Json
$status = & $engine status --json | ConvertFrom-Json
if ($prefs.ControlURL -ne $control -or $status.BackendState -ne 'Running') {throw 'Private network is not connected'}
Write-Host 'Connected:' $status.TailscaleIPs[0]
if (!(Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\Tailscale').FailureActions) {
    throw 'Missing service recovery configuration'
}

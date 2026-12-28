$ErrorActionPreference = 'Stop'
$assets = Join-Path $PSScriptRoot 'resources\app'
$package = Get-Content -Raw -LiteralPath (Join-Path $assets 'package.json') | ConvertFrom-Json
foreach ($file in @('i18n.js','legacy-events.json','locales\manifest.json','locales\legacy.v1.json','locales\en\common.json','locales\zh-Hans\common.json','fleet\access.js','fleet\services-view.js','fleet\events-view.js','fleet\directory.js','fleet\workspace.css')) {
    if (!(Test-Path -PathType Leaf -LiteralPath (Join-Path $assets $file))) {throw "Missing client file $file"}
}
Write-Host 'IsletLink' $package.version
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
$app = Join-Path $PSScriptRoot 'PerceptLeap Net.exe'
Start-Process $app
Start-Sleep 6
$windows = @(Get-Process 'PerceptLeap Net' | Where-Object { $_.Path -eq $app -and $_.MainWindowHandle -ne 0 })
if (!$windows.Count) {throw 'Desktop window unavailable'}
Write-Host 'Window and HTTPS passed. Sign in with your existing account and confirm this device.'
Read-Host 'Press Enter after authorization'
$prefs = & $engine debug prefs | ConvertFrom-Json
$status = & $engine status --json | ConvertFrom-Json
if ($prefs.ControlURL -ne $control -or $status.BackendState -ne 'Running') {throw 'Private network is not connected'}
Write-Host 'Connected:' $status.TailscaleIPs[0]
foreach ($name in @('Tailscale','IsletLinkAgent')) {
    $svc = Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\$name"
    if (!$svc.FailureActions -or $svc.FailureActionsOnNonCrashFailures -ne 1) {
        throw "Missing recovery configuration for $name"
    }
    if ((Get-Service $name).Status -ne 'Running') {throw "$name unavailable"}
}
Write-Host 'Private connection and both service recovery policies verified.'

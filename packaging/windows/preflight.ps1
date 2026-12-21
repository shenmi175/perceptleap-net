param([string]$Preserve='0')
$ErrorActionPreference = 'Stop'
if (Get-Process -Name 'PerceptLeap Net' -ErrorAction SilentlyContinue) { exit 10 }
$record = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\PerceptLeapNet'
$marker = Get-ItemProperty 'HKLM:\SOFTWARE\PerceptLeapNet'
$service = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\Tailscale'
if ($record.InstallLocation) {
    $binary = Join-Path $env:ProgramFiles 'PerceptLeap Engine\tailscaled.exe'
    if ($marker.Engine -ne $binary) { exit 11 }
} else {
    $binary = Join-Path $env:ProgramFiles 'Tailscale\tailscaled.exe'
    $msi = Join-Path $env:ProgramFiles 'PerceptLeap Net\engine.msi'
    if ($marker.Engine -or (Get-FileHash -LiteralPath $msi).Hash -ne 'd2eb69e103b08a5b77de9d7cb8555541aa99f7dfc6048850b2286a1048c885f9') { exit 11 }
}
if ($service.ImagePath.Trim('"') -ne $binary) { exit 11 }
if ($Preserve -eq '1') {
    $site = Join-Path $env:ProgramFiles 'PerceptLeap Engine\site.json'
    if ($marker.Pending -eq '1') {
        if ($service.Start -ne 4 -or (Test-Path -LiteralPath $site)) { exit 12 }
        exit 0
    }
    if (!(Test-Path -LiteralPath $site)) {
        $app = Join-Path $record.InstallLocation 'resources\app'
        $code = Get-Content -LiteralPath (Join-Path $app 'engine.js') -Raw
        $auth = Get-Content -LiteralPath (Join-Path $app 'auth.js') -Raw
        if ($code -notmatch "const server='https://([a-z0-9.-]+)'") { exit 12 }
        $network = $Matches[1]
        if ($auth -notmatch "const accountURL='https://([a-z0-9.-]+)/if/user/'") { exit 12 }
        $identity = $Matches[1]
        $policy = Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Tailscale'
        if ($policy.LoginURL -ne "https://$network") { exit 12 }
        @{network=$network;identity=$identity} | ConvertTo-Json | Set-Content -LiteralPath "$site.tmp" -Encoding ASCII
        Move-Item -LiteralPath "$site.tmp" -Destination $site
    }
}
exit 0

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
exit 0

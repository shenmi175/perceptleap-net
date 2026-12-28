param([ValidateSet('Stop','Start','Remove')][string]$Action)
$ErrorActionPreference='Stop'
$name='IsletLinkAgent'
$marker='HKLM:\SOFTWARE\PerceptLeapNet'
$exe=Join-Path $PSScriptRoot 'isletlink-agent.exe'
$path='"'+$exe+'"'
$state=Join-Path $PSScriptRoot 'agent-state'
$svc=Get-Service $name -ErrorAction SilentlyContinue
if ($svc) {
    if ((Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\$name").ImagePath -ne $path) { throw 'Unrelated service' }
    Stop-Service $name
    $svc.WaitForStatus('Stopped',[TimeSpan]::FromSeconds(20))
}
if ($Action -eq 'Stop') { exit 0 }
if ($Action -eq 'Remove') {
    if ($svc) {
        & "$env:SystemRoot\System32\sc.exe" delete $name | Out-Null
        if ($LASTEXITCODE) { throw 'Agent removal failed' }
    }
    if (Test-Path $state) { Remove-Item -LiteralPath $state -Recurse -Force }
    exit 0
}
if ((Get-ItemProperty $marker).Engine -ne (Join-Path $PSScriptRoot 'tailscaled.exe')) { throw 'Unverified engine' }
$sid=(Get-ItemProperty $marker).AgentOwner
if (!$sid) {
    $session=(Get-Process -Id $PID).SessionId
    $explorer=Get-CimInstance Win32_Process -Filter "Name='explorer.exe' AND SessionId=$session" | Select-Object -First 1
    if ($explorer) { $sid=(Invoke-CimMethod -InputObject $explorer -MethodName GetOwnerSid).Sid }
    if (!$sid) { $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value }
    New-ItemProperty $marker -Name AgentOwner -Value $sid -PropertyType String -Force | Out-Null
}
if ($sid -notmatch '^S-1-[0-9-]+$') { throw 'Invalid operator' }
if (!(Test-Path $state)) { New-Item -ItemType Directory $state | Out-Null }
& "$env:SystemRoot\System32\icacls.exe" $state /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' ("*"+$sid+':(OI)(CI)RX') | Out-Null
if ($LASTEXITCODE) { throw 'Agent ACL failed' }
if (!$svc) { New-Service -Name $name -DisplayName 'IsletLink Agent' -BinaryPathName $path -StartupType Automatic | Out-Null }
& "$env:SystemRoot\System32\sc.exe" failure $name reset= 86400 actions= restart/5000/restart/15000/restart/60000 | Out-Null
if ($LASTEXITCODE) { throw 'Recovery policy failed' }
& "$env:SystemRoot\System32\sc.exe" failureflag $name 1 | Out-Null
if ($LASTEXITCODE) { throw 'Recovery flag failed' }
Start-Service $name
(Get-Service $name).WaitForStatus('Running',[TimeSpan]::FromSeconds(15))

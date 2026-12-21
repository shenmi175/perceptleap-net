param([switch]$Remove,[switch]$KeepIdentity,[switch]$RestoreIdentity,[switch]$Install,[switch]$Configure,[string]$Network,[string]$Identity,[string]$Fingerprint)
$ErrorActionPreference = 'Stop'
$marker = 'HKLM:\SOFTWARE\PerceptLeapNet'
$service = 'HKLM:\SYSTEM\CurrentControlSet\Services\Tailscale'
$policy = 'HKLM:\SOFTWARE\Policies\Tailscale'
$state = Join-Path $env:ProgramData 'Tailscale'
$binary = Join-Path $PSScriptRoot 'tailscaled.exe'
$image = '"' + $binary + '"'
$site = Join-Path $PSScriptRoot 'site.json'
function Check-Signatures {
    foreach ($file in 'tailscaled.exe','tailscale.exe','wintun.dll') {
        if ((Get-AuthenticodeSignature (Join-Path $PSScriptRoot $file)).Status -ne 'Valid') { exit 19 }
    }
}
if ($Install) {
    foreach ($path in @($service,$marker,$state,$policy,$site,"$env:ProgramFiles\Tailscale\tailscale.exe")) {
        if (Test-Path $path) { exit 17 }
    }
    Check-Signatures
    New-Item $marker | Out-Null
    try {
        New-ItemProperty $marker -Name Engine -Value $binary | Out-Null
        New-ItemProperty $marker -Name Pending -Value '1' | Out-Null
        New-Service -Name Tailscale -DisplayName 'IsletLink Engine' -BinaryPathName $image -StartupType Disabled | Out-Null
        $created = $true
        New-ItemProperty $service -Name Environment -PropertyType MultiString -Value @('TS_NO_LOGS_NO_SUPPORT=true') | Out-Null
    } catch {
        if ($created) { & "$env:SystemRoot\System32\sc.exe" delete Tailscale | Out-Null }
        Remove-Item $marker -Force
        throw
    }
    exit 0
}
$owned = Get-ItemProperty $marker
if ($owned.Engine -ne $binary) { exit 17 }
if ($owned.Pending -eq '1') {
    $svc = Get-ItemProperty $service
    if ($svc.ImagePath -ne $image -or $svc.Start -ne 4 -or (Test-Path $site)) { exit 17 }
    if ($Remove) {
        & "$env:SystemRoot\System32\sc.exe" delete Tailscale | Out-Null
        if ($LASTEXITCODE) { throw 'Service removal failed' }
        Remove-Item $marker -Force
        exit 0
    }
    if (!$Configure -or $svc.Environment -notcontains 'TS_NO_LOGS_NO_SUPPORT=true' -or
        (Test-Path $policy) -or (Test-Path $state)) { exit 17 }
    if ($Fingerprint -cnotmatch '^[a-f0-9]{64}\z') { exit 20 }
    $config = @{network=$Network;identity=$Identity;fingerprint=$Fingerprint}
} elseif ($Configure) {
    $old = Get-Content -LiteralPath $site -Raw | ConvertFrom-Json
    if ($old.PSObject.Properties['fingerprint'] -or $old.network -cne $Network -or $old.identity -cne $Identity -or
        $Fingerprint -cnotmatch '^[a-f0-9]{64}\z') { exit 17 }
    $old | Add-Member -NotePropertyName fingerprint -NotePropertyValue $Fingerprint
    $old | ConvertTo-Json | Set-Content -LiteralPath "$site.tmp" -Encoding ASCII
    [IO.File]::Replace("$site.tmp",$site,"$site.bak")
    Remove-Item -LiteralPath "$site.bak"
    exit 0
} elseif ($Remove -or $RestoreIdentity) {
    $config = Get-Content -LiteralPath $site -Raw | ConvertFrom-Json
} else { exit 17 }
foreach ($hostName in @($config.network,$config.identity)) {
    if ($hostName -isnot [string] -or $hostName.Length -gt 253 -or $hostName -cnotmatch '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,63}\z' -or $hostName -like '*.example.com') { exit 20 }
}
if ($config.network -eq $config.identity) { exit 20 }
$settings = @{LoginURL=('https://'+$config.network); InstallUpdates='never'; CheckUpdates='never'}
function Remove-Engine {
    if (Test-Path $service) {
        if ((Get-ItemProperty $service).ImagePath -ne $image) { throw 'Unrelated service' }
        Stop-Service Tailscale
        & "$env:SystemRoot\System32\sc.exe" delete Tailscale | Out-Null
        if ($LASTEXITCODE) { throw 'Service removal failed' }
    }
    if (Test-Path $policy) {
        $current = Get-ItemProperty $policy
        foreach ($key in $settings.Keys) {
            if ($current.$key -eq $settings[$key]) { Remove-ItemProperty $policy -Name $key }
        }
        $item = Get-Item $policy
        if (!$item.ValueCount -and !$item.SubKeyCount) { Remove-Item $policy }
    }
    if (Test-Path $state) { Remove-Item -LiteralPath $state -Recurse -Force }
    Remove-Item $marker -Force
}
if ($RestoreIdentity -or ($Remove -and $KeepIdentity)) {
    $owned = Get-ItemProperty $marker
    $svc = Get-ItemProperty $service
    if ($owned.Engine -ne $binary -or $svc.ImagePath -ne $image) { throw 'Unexpected service owner' }
    if ($RestoreIdentity) {
        if ($owned.Retained -ne '1' -or $svc.Start -ne 4 -or
            (Get-ItemProperty $policy).LoginURL -ne $settings.LoginURL -or
            $svc.Environment -notcontains 'TS_NO_LOGS_NO_SUPPORT=true') { throw 'Invalid retained state' }
        Check-Signatures
        try {
            Set-Service Tailscale -StartupType Automatic
            Start-Service Tailscale
            (Get-Service Tailscale).WaitForStatus('Running',[TimeSpan]::FromSeconds(15))
            Remove-ItemProperty $marker -Name Retained
        } catch {
            Set-Service Tailscale -StartupType Disabled
            Stop-Service Tailscale
            throw
        }
    } else {
        Stop-Service Tailscale
        Set-Service Tailscale -StartupType Disabled
        New-ItemProperty $marker -Name Retained -Value '1' -PropertyType String -Force | Out-Null
    }
    exit 0
}
if ($Remove) {
    if ((Get-ItemProperty $marker).Engine -ne $binary) { throw 'Missing ownership marker' }
    Remove-Engine
    exit 0
}
Check-Signatures
# Claim the policy exclusively before changing the disabled service.
New-Item $policy | Out-Null
try {
    foreach ($key in $settings.Keys) {
        New-ItemProperty $policy -Name $key -PropertyType String -Value $settings[$key] | Out-Null
    }
    $config | ConvertTo-Json | Set-Content -LiteralPath "$site.tmp" -Encoding ASCII
    Set-Service Tailscale -StartupType Automatic
    Start-Service Tailscale
    (Get-Service Tailscale).WaitForStatus('Running',[TimeSpan]::FromSeconds(15))
    Move-Item -LiteralPath "$site.tmp" -Destination $site
    Remove-ItemProperty $marker -Name Pending
} catch {
    Set-Service Tailscale -StartupType Disabled
    Stop-Service Tailscale
    foreach ($file in @("$site.tmp",$site)) {
        if (Test-Path $file) { Remove-Item -LiteralPath $file }
    }
    foreach ($key in $settings.Keys) {
        if ((Get-ItemProperty $policy).$key -eq $settings[$key]) { Remove-ItemProperty $policy -Name $key }
    }
    $item = Get-Item $policy
    if (!$item.ValueCount -and !$item.SubKeyCount) { Remove-Item $policy }
    throw
}

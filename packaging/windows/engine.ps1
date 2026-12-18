param([switch]$Remove,[switch]$KeepIdentity,[switch]$RestoreIdentity,[switch]$ValidateOnly,[switch]$ChooseSite,[string]$ConfigFile)
$ErrorActionPreference = 'Stop'
$marker = 'HKLM:\SOFTWARE\PerceptLeapNet'
$service = 'HKLM:\SYSTEM\CurrentControlSet\Services\Tailscale'
$policy = 'HKLM:\SOFTWARE\Policies\Tailscale'
$state = Join-Path $env:ProgramData 'Tailscale'
$binary = Join-Path $PSScriptRoot 'tailscaled.exe'
$image = '"' + $binary + '"'
$site = Join-Path $PSScriptRoot 'site.json'
if ($ChooseSite) {
    if (!$ValidateOnly) { exit 20 }
    Add-Type -AssemblyName Microsoft.VisualBasic
    Add-Type -AssemblyName System.Windows.Forms
    $code = [Microsoft.VisualBasic.Interaction]::InputBox("请粘贴另一台电脑上「添加设备」中的站点接入码。留空可选择 site.json。", "屿连 · 连接站点").Trim()
    if ($code -cmatch '^islet:([a-z0-9.-]+)/([a-z0-9.-]+)\z') {
        $config = @{network=$Matches[1];identity=$Matches[2]}
    } elseif (!$code) {
        $picker = New-Object System.Windows.Forms.OpenFileDialog
        $picker.Filter = 'JSON (*.json)|*.json'
        if ($picker.ShowDialog() -ne 'OK') { exit 20 }
        $config = Get-Content -LiteralPath $picker.FileName -Raw | ConvertFrom-Json
    } else { exit 20 }
} elseif ($Remove -or $RestoreIdentity) {
    $config = Get-Content -LiteralPath $site -Raw | ConvertFrom-Json
} else {
    if (!(Test-Path -LiteralPath $ConfigFile -PathType Leaf)) { exit 20 }
    $config = Get-Content -LiteralPath $ConfigFile -Raw | ConvertFrom-Json
}
foreach ($hostName in @($config.network,$config.identity)) {
    if ($hostName -isnot [string] -or $hostName.Length -gt 253 -or $hostName -cnotmatch '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,63}\z' -or $hostName -like '*.example.com') { exit 20 }
}
if ($config.network -eq $config.identity) { exit 20 }
if ($ValidateOnly) {
    if ($ChooseSite) {
        $detail = "网络服务  https://$($config.network)`n身份服务  https://$($config.identity)`n`n请核对两个地址，仅导入可信站点。"
        if ([System.Windows.Forms.MessageBox]::Show($detail, '确认站点', 'OKCancel', 'Question', 'Button2') -ne 'OK') { exit 20 }
    }
    @{network=$config.network;identity=$config.identity} | ConvertTo-Json | Set-Content -LiteralPath $site -Encoding ASCII
    exit 0
}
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
        foreach ($file in 'tailscaled.exe','tailscale.exe','wintun.dll') {
            if ((Get-AuthenticodeSignature (Join-Path $PSScriptRoot $file)).Status -ne 'Valid') { exit 19 }
        }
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
foreach ($path in @($service,$marker,$state,$policy,"$env:ProgramFiles\Tailscale\tailscale.exe")) {
    if (Test-Path $path) { exit 17 }
}
foreach ($file in 'tailscaled.exe','tailscale.exe','wintun.dll') {
    if ((Get-AuthenticodeSignature (Join-Path $PSScriptRoot $file)).Status -ne 'Valid') { exit 19 }
}
@{network=$config.network;identity=$config.identity} | ConvertTo-Json | Set-Content -LiteralPath $site -Encoding ASCII
New-Item $marker | Out-Null
New-ItemProperty $marker -Name Engine -Value $binary | Out-Null
try {
    New-Item $policy | Out-Null
    foreach ($key in $settings.Keys) {
        New-ItemProperty $policy -Name $key -PropertyType String -Value $settings[$key] | Out-Null
    }
    New-Service -Name Tailscale -DisplayName 'IsletLink Engine' -BinaryPathName $image -StartupType Manual | Out-Null
    New-ItemProperty $service -Name Environment -PropertyType MultiString -Value @('TS_NO_LOGS_NO_SUPPORT=true') | Out-Null
    Set-Service Tailscale -StartupType Automatic
    Start-Service Tailscale
    (Get-Service Tailscale).WaitForStatus('Running',[TimeSpan]::FromSeconds(15))
} catch {
    Remove-Engine
    throw
}

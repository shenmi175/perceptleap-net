Var Restore
Var KeepArg
Var OldDir
Var OldVersion
Var Legacy
Var Preserve
Var SiteFile

Function ChooseSite
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "engine.ps1"
  StrCpy $SiteFile "$EXEDIR\site.json"
  IfFileExists "$SiteFile" validateSite
  IfSilent invalidSite
  StrCpy $0 1
  ${DisableX64FSRedirection}
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "$PLUGINSDIR\engine.ps1" -ValidateOnly -ChooseSite' $0
  ${EnableX64FSRedirection}
  StrCmp $0 0 siteReady invalidSite
  validateSite:
    StrCpy $0 1
    ${DisableX64FSRedirection}
    ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\engine.ps1" -ValidateOnly -ConfigFile "$SiteFile"' $0
    ${EnableX64FSRedirection}
    StrCmp $0 0 0 invalidSite
  siteReady:
    StrCpy $SiteFile "$PLUGINSDIR\site.json"
    Return
  invalidSite:
    MessageBox MB_ICONSTOP "未确认有效的接入码或站点配置，已停止安装。" /SD IDOK
    Abort
FunctionEnd

; Only accept this product's machine-wide installation record.
Function .onInit
  ${IfNot} ${RunningX64}
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegStr $0 HKLM "${REGKEY}" "DisplayName"
  ${If} $0 == ""
    ReadRegStr $0 HKLM "SOFTWARE\PerceptLeapNet" "Retained"
    ${If} $0 == "1"
      ReadRegStr $0 HKLM "SOFTWARE\PerceptLeapNet" "Engine"
      StrCmp $0 "${ENGINE_DIR}\tailscaled.exe" 0 conflict
      IfFileExists "$PROGRAMFILES64\Tailscale\tailscale.exe" conflict
      IfFileExists "${ENGINE_DIR}\site.json" 0 conflict
      MessageBox MB_OKCANCEL "已找到本机保留的组网身份。继续安装将恢复原站点和网络服务。" /SD IDCANCEL IDCANCEL conflict
      StrCpy $Restore 1
      StrCpy $Preserve 1
      Return
    ${EndIf}
    IfFileExists "${ENGINE_DIR}\*.*" conflict
    IfFileExists "$PROGRAMFILES64\Tailscale\tailscale.exe" conflict
    ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\Tailscale" "ImagePath"
    StrCmp $0 "" 0 conflict
    Return
  ${EndIf}
  StrCmp $0 "${BRAND}" +2
  StrCmp $0 "PerceptLeap Net" 0 conflict
  ReadRegStr $OldVersion HKLM "${REGKEY}" "DisplayVersion"
  ReadRegStr $OldDir HKLM "${REGKEY}" "InstallLocation"
  ${If} $OldDir == ""
    ; Before 0.4.3 the client and its companion MSI had fixed paths.
    ${If} $OldVersion != "0.2.0"
    ${AndIf} $OldVersion != "0.3.0"
    ${AndIf} $OldVersion != "0.4.0"
    ${AndIf} $OldVersion != "0.4.1"
    ${AndIf} $OldVersion != "0.4.2"
      Goto conflict
    ${EndIf}
    StrCpy $Legacy 1
    StrCpy $OldDir "$PROGRAMFILES64\PerceptLeap Net"
    IfFileExists "$OldDir\engine.msi" 0 conflict
    IfFileExists "$OldDir\engine.ps1" 0 conflict
    IfFileExists "${ENGINE_DIR}\*.*" conflict
  ${Else}
    ; These versions share the same client file manifest and engine.
    ${If} $OldVersion != "0.4.3"
    ${AndIf} $OldVersion != "0.4.4"
    ${AndIf} $OldVersion != "0.4.5"
    ${AndIf} $OldVersion != "0.4.6"
    ${AndIf} $OldVersion != "0.5.0"
    ${AndIf} $OldVersion != "0.5.1"
    ${AndIf} $OldVersion != "0.5.2"
    ${AndIf} $OldVersion != "0.6.0"
    ${AndIf} $OldVersion != "0.7.0"
    ${AndIf} $OldVersion != "0.8.0"
    ${AndIf} $OldVersion != "0.8.1"
    ${AndIf} $OldVersion != "0.9.0"
    ${AndIf} $OldVersion != "0.9.1"
    ${AndIf} $OldVersion != "0.10.0"
    ${AndIf} $OldVersion != "${VERSION}"
      Goto conflict
    ${EndIf}
    ReadRegStr $0 HKLM "SOFTWARE\PerceptLeapNet" "Engine"
    StrCmp $0 "${ENGINE_DIR}\tailscaled.exe" 0 conflict
    IfFileExists "${ENGINE_DIR}\engine.ps1" 0 conflict
    IfFileExists "$PROGRAMFILES64\Tailscale\tailscale.exe" conflict
  ${EndIf}
  ReadRegStr $0 HKLM "${REGKEY}" "UninstallString"
  StrCmp $0 '"$OldDir\Uninstall.exe"' 0 conflict
  IfFileExists "$OldDir\Uninstall.exe" 0 conflict
  IfFileExists "$OldDir\PerceptLeap Net.exe" 0 conflict
  StrCpy $INSTDIR "$OldDir"
  Return
  conflict:
    MessageBox MB_ICONSTOP "发现独立 Tailscale、残留文件或无法核实的安装记录。未卸载任何软件。请在系统「已安装的应用」中核对后重试。" /SD IDOK
    Abort
FunctionEnd

Function ValidateDirectory
  StrCmp $INSTDIR "${ENGINE_DIR}" invalid
  StrCmp $INSTDIR "$PROGRAMFILES64\Tailscale" invalid
  StrCmp $INSTDIR $OldDir done
  IfFileExists "$INSTDIR\*.*" invalid done
  invalid:
    MessageBox MB_ICONSTOP "请使用原安装目录，或选择一个新的专用目录。" /SD IDOK
    Abort
  done:
FunctionEnd

!macro Reinstall
  ${If} $OldDir != ""
    IfSilent canceled
    ${If} $Legacy != 1
    ${AndIf} $INSTDIR == $OldDir
      MessageBox MB_YESNOCANCEL|MB_ICONQUESTION "检测到已安装版本 $OldVersion。$\r$\n$\r$\n是：原地更新客户端，保留网络服务和设备登录状态（推荐）。$\r$\n否：进入卸载重装确认。$\r$\n取消：退出安装。" IDYES keepSession IDNO fullRemoval
      Goto canceled
      keepSession:
        StrCpy $Preserve 1
        Goto prepareRemoval
    ${EndIf}
    fullRemoval:
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "检测到已安装版本 $OldVersion。$\r$\n$OldDir$\r$\n$\r$\n卸载旧版并继续安装 ${VERSION} 吗？$\r$\n这会断开本机连接、删除本机登录状态，安装后需要重新登录。请先备份旧目录中的个人文件。$\r$\n选择「否」将保留旧版并退出。" IDYES prepareRemoval
    canceled:
      SetErrorLevel 2
      Abort
    prepareRemoval:
      InitPluginsDir
      SetOutPath "$PLUGINSDIR"
      File "preflight.ps1"
    checkRunning:
      StrCpy $0 1
      ${DisableX64FSRedirection}
      ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\preflight.ps1" -Preserve "$Preserve"' $0
      ${EnableX64FSRedirection}
      ${If} $0 == 10
        MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "请右键系统托盘图标，退出组网客户端后重试。仅关闭窗口可能仍在后台运行。" IDRETRY checkRunning
        Goto canceled
      ${ElseIf} $0 != 0
        MessageBox MB_ICONSTOP "无法核实旧版网络服务的归属。未卸载旧版，请检查系统中的 Tailscale 服务。"
        Abort
      ${EndIf}
      ${If} $Preserve == 1
        DetailPrint "保留网络服务和设备登录状态。"
        Goto updateOnly
      ${EndIf}
      Call ChooseSite
      DetailPrint "正在卸载旧版本 $OldVersion…"
      ClearErrors
      ${If} $Legacy == 1
        CopyFiles /SILENT "$OldDir\Uninstall.exe" "$PLUGINSDIR"
      ${Else}
        ; Never elevate an executable from a user-selected install directory.
        WriteUninstaller "$PLUGINSDIR\Uninstall.exe"
      ${EndIf}
      IfErrors failed
      ; A temporary copy with _?= waits for the actual uninstall, not its launcher.
      ExecWait '"$PLUGINSDIR\Uninstall.exe" /S _?=$OldDir' $0
      IfErrors failed
      StrCmp $0 0 0 failed
      ReadRegStr $0 HKLM "${REGKEY}" "DisplayName"
      StrCmp $0 "" 0 failed
      StrCpy $1 20
    waiting:
      ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\Tailscale" "ImagePath"
      StrCmp $0 "" 0 retryRemoval
      IfFileExists "${ENGINE_DIR}\*.*" retryRemoval
      IfFileExists "$PROGRAMFILES64\Tailscale\tailscale.exe" retryRemoval
      IfFileExists "$OldDir\PerceptLeap Net.exe" retryRemoval
      IfFileExists "$OldDir\Uninstall.exe" retryRemoval
      Goto ready
    retryRemoval:
      Sleep 500
      IntOp $1 $1 - 1
      IntCmp $1 0 failed failed waiting
    failed:
      MessageBox MB_ICONSTOP "旧版卸载未完成，已停止安装。请关闭相关程序，必要时重启 Windows 后重新运行安装包。"
      Abort
    ready:
      DetailPrint "旧版已卸载。"
    updateOnly:
  ${EndIf}
!macroend

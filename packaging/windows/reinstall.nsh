Var Restore
Var KeepArg
Var OldDir
Var OldVersion
Var Legacy
Var Preserve
!include "locales.nsh"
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
      MessageBox MB_OKCANCEL "$(RestoreIdentity)" /SD IDCANCEL IDCANCEL conflict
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
  ; DisplayName is stored in the language used at installation time.
  StrCmp $0 "IsletLink | 屿连" +3
  StrCmp $0 "IsletLink" +2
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
    ${AndIf} $OldVersion != "0.11.0"
    ${AndIf} $OldVersion != "0.11.1"
    ${AndIf} $OldVersion != "0.12.0"
    ${AndIf} $OldVersion != "0.12.1"
    ${AndIf} $OldVersion != "0.12.2"
    ${AndIf} $OldVersion != "0.12.3"
    ${AndIf} $OldVersion != "0.13.0"
    ${AndIf} $OldVersion != "0.13.1"
    ${AndIf} $OldVersion != "0.14.0"
    ${AndIf} $OldVersion != "0.15.0"
    ${AndIf} $OldVersion != "0.16.0"
    ${AndIf} $OldVersion != "0.17.0"
    ${AndIf} $OldVersion != "0.17.1"
    ${AndIf} $OldVersion != "0.18.0"
    ${AndIf} $OldVersion != "0.18.1"
    ${AndIf} $OldVersion != "0.19.0"
    ${AndIf} $OldVersion != "0.20.0"
    ${AndIf} $OldVersion != "0.21.0"
    ${AndIf} $OldVersion != "0.22.0"
    ${AndIf} $OldVersion != "0.23.0"
    ${AndIf} $OldVersion != "0.24.0"
    ${AndIf} $OldVersion != "0.24.1"
    ${AndIf} $OldVersion != "0.24.2"
    ${AndIf} $OldVersion != "0.24.3"
    ${AndIf} $OldVersion != "0.25.0"
    ${AndIf} $OldVersion != "0.26.0"
    ${AndIf} $OldVersion != "0.27.0"
    ${AndIf} $OldVersion != "0.27.1"
    ${AndIf} $OldVersion != "0.27.2"
    ${AndIf} $OldVersion != "0.28.0"
    ${AndIf} $OldVersion != "0.29.0"
    ${AndIf} $OldVersion != "0.30.0"
    ${AndIf} $OldVersion != "0.30.1"
    ${AndIf} $OldVersion != "0.31.0"
    ${AndIf} $OldVersion != "0.32.0"
    ${AndIf} $OldVersion != "0.33.0"
    ${AndIf} $OldVersion != "0.34.0"
    ${AndIf} $OldVersion != "0.35.0"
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
    MessageBox MB_ICONSTOP "$(OtherInstallation)" /SD IDOK
    Abort
FunctionEnd

Function ValidateDirectory
  StrCmp $INSTDIR "${ENGINE_DIR}" invalid
  StrCmp $INSTDIR "$PROGRAMFILES64\Tailscale" invalid
  StrCmp $INSTDIR $OldDir done
  IfFileExists "$INSTDIR\*.*" invalid done
  invalid:
    MessageBox MB_ICONSTOP "$(UseDedicatedDirectory)" /SD IDOK
    Abort
  done:
FunctionEnd

!macro Reinstall
  ${If} $OldDir != ""
    IfSilent canceled
    ${If} $Legacy != 1
    ${AndIf} $INSTDIR == $OldDir
      MessageBox MB_YESNOCANCEL|MB_ICONQUESTION "$(UpdateChoice)" IDYES keepSession IDNO fullRemoval
      Goto canceled
      keepSession:
        StrCpy $Preserve 1
        Goto prepareRemoval
    ${EndIf}
    fullRemoval:
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(ReinstallChoice)" IDYES prepareRemoval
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
        MessageBox MB_RETRYCANCEL|MB_ICONINFORMATION "$(QuitFirst)" IDRETRY checkRunning
        Goto canceled
      ${ElseIf} $0 != 0
        MessageBox MB_ICONSTOP "$(UnknownService)"
        Abort
      ${EndIf}
      ${If} $Preserve == 1
        DetailPrint "$(Preserved)"
        Goto updateOnly
      ${EndIf}
      DetailPrint "$(Removing)"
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
      MessageBox MB_ICONSTOP "$(OldRemovalFailed)"
      Abort
    ready:
      DetailPrint "$(Removed)"
    updateOnly:
  ${EndIf}
!macroend

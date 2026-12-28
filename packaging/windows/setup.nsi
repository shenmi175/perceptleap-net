Unicode true
!include "x64.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"
!include "MUI2.nsh"
Name "$(ProductTitle)"
OutFile "${OUT}"
InstallDir "$PROGRAMFILES64\PerceptLeap Net"
RequestExecutionLevel admin
SetCompressor zlib
SetCompress force
!define MUI_ICON "app.ico"
!define REGKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\PerceptLeapNet"
!define ENGINE_DIR "$PROGRAMFILES64\PerceptLeap Engine"
!define MUI_DIRECTORYPAGE_TEXT_TOP "$(ChooseDirectory)"
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE ValidateDirectory
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"
!include "reinstall.nsh"
!macro AgentAction ACTION
  StrCpy $0 1
  ${DisableX64FSRedirection}
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ENGINE_DIR}\agent.ps1" -Action ${ACTION}' $0
  ${EnableX64FSRedirection}
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "$(AgentFailed)"
    Abort
  ${EndIf}
!macroend
!macro RemoveEngineFiles
  Delete /REBOOTOK "${ENGINE_DIR}\tailscale.exe"
  Delete /REBOOTOK "${ENGINE_DIR}\tailscaled.exe"
  Delete /REBOOTOK "${ENGINE_DIR}\wintun.dll"
  Delete "${ENGINE_DIR}\site.json"
  Delete "${ENGINE_DIR}\LICENSE"
  Delete "${ENGINE_DIR}\engine.ps1"
  RMDir /REBOOTOK "${ENGINE_DIR}"
!macroend
Section
  SetShellVarContext all
  SetRegView 64
  Call ValidateDirectory
  StrCmp $Restore 1 clientFiles
  !insertmacro Reinstall
  StrCmp $Preserve 1 clientFiles
  IfFileExists "$INSTDIR\*.*" 0 +3
    MessageBox MB_ICONSTOP "$(FolderNotEmpty)" /SD IDOK
    Abort
  clientFiles:
  Delete "$INSTDIR\resources\app\recovery.js"
  Delete "$INSTDIR\resources\app\background\history.js"
  Delete "$INSTDIR\resources\app\background\updates.js"
  Delete "$INSTDIR\resources\app\setup.html"
  Delete "$INSTDIR\resources\app\devices\access.js"
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}/*"
  File "app.ico"
  SetOutPath "${ENGINE_DIR}"
  File "engine.ps1"
  ${If} $Restore == 1
    StrCpy $0 1
    ${DisableX64FSRedirection}
    ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ENGINE_DIR}\engine.ps1" -RestoreIdentity' $0
    ${EnableX64FSRedirection}
    ${If} $0 != 0
      SetOutPath "$TEMP"
      !include "${REMOVE}"
      Delete "$INSTDIR\app.ico"
      MessageBox MB_ICONSTOP "$(RestoreFailed)"
      Abort
    ${EndIf}
  ${EndIf}
  StrCmp $Preserve 1 registration
  File "${ENGINE}/*"
  StrCpy $0 1
  ${DisableX64FSRedirection}
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ENGINE_DIR}\engine.ps1" -Install' $0
  ${EnableX64FSRedirection}
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "$(EngineFailed)"
    SetOutPath "$TEMP"
    !insertmacro RemoveEngineFiles
    !include "${REMOVE}"
    Delete "$INSTDIR\app.ico"
    RMDir "$INSTDIR"
    Abort
  ${EndIf}
  registration:
  SetOutPath "${ENGINE_DIR}"
  File "agent.ps1"
  !insertmacro AgentAction Stop
  File /oname=agent-NOTICES.txt "${NOTICES}"
  File "${AGENT}"
  !insertmacro AgentAction Start
  ; Only install recovery for the registered, product-owned engine.
  ReadRegStr $0 HKLM "SYSTEM\CurrentControlSet\Services\Tailscale" "ImagePath"
  ${If} $0 == '"${ENGINE_DIR}\tailscaled.exe"'
  ${OrIf} $0 == "${ENGINE_DIR}\tailscaled.exe"
    ${DisableX64FSRedirection}
    nsExec::ExecToLog '"$SYSDIR\sc.exe" failure Tailscale reset= 86400 actions= restart/5000/restart/15000/restart/60000'
    Pop $0
    ${If} $0 == 0
      nsExec::ExecToLog '"$SYSDIR\sc.exe" failureflag Tailscale 1'
      Pop $0
    ${EndIf}
    ${EnableX64FSRedirection}
    ${If} $0 != 0
      MessageBox MB_ICONEXCLAMATION "$(RecoveryFailed)" /SD IDOK
    ${EndIf}
  ${EndIf}
  WriteRegStr HKLM "${REGKEY}" "InstallLocation" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ; Windows paths cannot contain the ASCII vertical bar.
  Delete "$SMPROGRAMS\PerceptLeap Net.lnk"
  Delete "$DESKTOP\PerceptLeap Net.lnk"
  Delete "$SMPROGRAMS\IsletLink 屿连.lnk"
  Delete "$DESKTOP\IsletLink 屿连.lnk"
  Delete "$SMPROGRAMS\IsletLink.lnk"
  Delete "$DESKTOP\IsletLink.lnk"
  CreateShortcut "$SMPROGRAMS\$(ProductLink).lnk" "$INSTDIR\PerceptLeap Net.exe" "" "$INSTDIR\app.ico"
  CreateShortcut "$DESKTOP\$(ProductLink).lnk" "$INSTDIR\PerceptLeap Net.exe" "" "$INSTDIR\app.ico"
  WriteRegStr HKLM "${REGKEY}" "DisplayName" "$(ProductTitle)"
  WriteRegStr HKLM "${REGKEY}" "DisplayIcon" "$INSTDIR\app.ico"
  WriteRegStr HKLM "${REGKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKLM "${REGKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  SetShellVarContext all
  SetRegView 64
  StrCpy $KeepArg ""
  ReadRegStr $0 HKLM "SOFTWARE\PerceptLeapNet" "Pending"
  StrCmp $0 "1" chosen
  IfSilent silentOptions
  MessageBox MB_YESNOCANCEL "$(KeepIdentity)" IDYES keepIdentity IDNO chosen
  Abort
  silentOptions:
    ${GetParameters} $1
    ClearErrors
    ${GetOptions} $1 "/KEEPIDENTITY" $2
    IfErrors chosen
  keepIdentity:
    StrCpy $KeepArg "-KeepIdentity"
  chosen:
  ReadRegStr $INSTDIR HKLM "${REGKEY}" "InstallLocation"
  StrCmp $INSTDIR "" 0 +2
    Abort
  SetOutPath "$TEMP"
  StrCpy $0 1
  ${DisableX64FSRedirection}
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${ENGINE_DIR}\engine.ps1" -Remove $KeepArg' $0
  ${EnableX64FSRedirection}
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "$(RemoveFailed)"
    Abort
  ${EndIf}
  Delete "$SMPROGRAMS\PerceptLeap Net.lnk"
  Delete "$DESKTOP\PerceptLeap Net.lnk"
  Delete "$SMPROGRAMS\IsletLink 屿连.lnk"
  Delete "$DESKTOP\IsletLink 屿连.lnk"
  Delete "$SMPROGRAMS\IsletLink.lnk"
  Delete "$DESKTOP\IsletLink.lnk"
  ${If} ${FileExists} "${ENGINE_DIR}\agent.ps1"
    !insertmacro AgentAction Remove
  ${EndIf}
  Delete "${ENGINE_DIR}\agent-NOTICES.txt"
  Delete /REBOOTOK "${ENGINE_DIR}\isletlink-agent.exe"
  Delete "${ENGINE_DIR}\agent.ps1"
  DeleteRegKey HKLM "${REGKEY}"
  ${If} $KeepArg == ""
    !insertmacro RemoveEngineFiles
  ${EndIf}
  !include "${REMOVE}"
  Delete "$INSTDIR\resources\app\setup.html"
  Delete "$INSTDIR\app.ico"
  Delete /REBOOTOK "$INSTDIR\Uninstall.exe"
  RMDir /REBOOTOK "$INSTDIR"
SectionEnd

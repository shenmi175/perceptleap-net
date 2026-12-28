; Use complete messages. Preserve NSIS variables and all button meanings.

LangString ProductTitle ${LANG_SIMPCHINESE} "IsletLink | 屿连"
LangString ProductTitle ${LANG_ENGLISH} "IsletLink"

LangString ProductLink ${LANG_SIMPCHINESE} "IsletLink 屿连"
LangString ProductLink ${LANG_ENGLISH} "IsletLink"

LangString ChooseDirectory ${LANG_SIMPCHINESE} "选择客户端安装目录。如已安装 IsletLink 或原 PerceptLeap Net，点击「安装」后可选择原地更新或卸载重装。网络服务将安装在受保护的系统目录中。"
LangString ChooseDirectory ${LANG_ENGLISH} "Choose an installation folder. If IsletLink or PerceptLeap Net is already installed, you can update it in place or reinstall after clicking Install. The network service uses a protected system folder."

LangString AgentFailed ${LANG_SIMPCHINESE} "后台服务操作失败，请检查服务归属及系统权限。"
LangString AgentFailed ${LANG_ENGLISH} "Could not manage the background service. Check service ownership and system permissions."

LangString FolderNotEmpty ${LANG_SIMPCHINESE} "目录仍有其他文件，已保留这些文件。请重新运行安装包并选择新目录。"
LangString FolderNotEmpty ${LANG_ENGLISH} "This folder contains other files. Nothing was removed. Run the installer again and choose an empty folder."

LangString RestoreFailed ${LANG_SIMPCHINESE} "无法安全恢复网络服务。已保留原设备身份，请检查服务归属与签名。"
LangString RestoreFailed ${LANG_ENGLISH} "Could not safely restore the network service. Your device identity was kept. Check service ownership and signatures."

LangString EngineFailed ${LANG_SIMPCHINESE} "网络引擎安装失败 ($0)。17 表示已有服务、数据或策略，19 表示签名验证失败。"
LangString EngineFailed ${LANG_ENGLISH} "Network engine installation failed ($0). Code 17 means an existing service, data or policy was found. Code 19 means signature verification failed."

LangString RecoveryFailed ${LANG_SIMPCHINESE} "未能启用网络服务崩溃恢复，请检查系统服务权限。"
LangString RecoveryFailed ${LANG_ENGLISH} "Could not enable crash recovery for the network service. Check service permissions."

LangString KeepIdentity ${LANG_SIMPCHINESE} "保留设备身份以便重装吗？选择是将停用并保留专用服务和本机配置，选择否将删除服务和本机设备密钥。服务器记录不变。"
LangString KeepIdentity ${LANG_ENGLISH} "Keep this device identity for reinstallation? Yes disables and keeps the network service and local configuration. No removes the service and local device keys. The server record is unchanged."

LangString RemoveFailed ${LANG_SIMPCHINESE} "引擎卸载失败，请关闭客户端并检查服务。"
LangString RemoveFailed ${LANG_ENGLISH} "Could not remove the network engine. Quit IsletLink and check the service."

LangString RestoreIdentity ${LANG_SIMPCHINESE} "已找到本机保留的组网身份。继续安装将恢复原站点和网络服务。"
LangString RestoreIdentity ${LANG_ENGLISH} "Found a saved identity on this computer. Continue to restore its network and service."

LangString OtherInstallation ${LANG_SIMPCHINESE} "发现独立 Tailscale、残留文件或无法核实的安装记录。未卸载任何软件。请在系统「已安装的应用」中核对后重试。"
LangString OtherInstallation ${LANG_ENGLISH} "A separate Tailscale installation, leftover files or an unverified installation was found. Nothing was removed. Check Installed apps in Windows and try again."

LangString UseDedicatedDirectory ${LANG_SIMPCHINESE} "请使用原安装目录，或选择一个新的专用目录。"
LangString UseDedicatedDirectory ${LANG_ENGLISH} "Choose the original installation folder or a new, dedicated folder."

LangString UpdateChoice ${LANG_SIMPCHINESE} "检测到已安装版本 $OldVersion。$\r$\n$\r$\n是：原地更新客户端，保留网络服务和设备登录状态（推荐）。$\r$\n否：进入卸载重装确认。$\r$\n取消：退出安装。"
LangString UpdateChoice ${LANG_ENGLISH} "Version $OldVersion is installed.$\r$\n$\r$\nYes — Update in place, keeping the network service and device sign-in (recommended).$\r$\nNo — Review the uninstall and reinstall option.$\r$\nCancel — Exit setup."

LangString ReinstallChoice ${LANG_SIMPCHINESE} "检测到已安装版本 $OldVersion。$\r$\n$OldDir$\r$\n$\r$\n卸载旧版并继续安装 ${VERSION} 吗？$\r$\n这会断开本机连接、删除本机登录状态，安装后需要重新登录。请先备份旧目录中的个人文件。$\r$\n选择「否」将保留旧版并退出。"
LangString ReinstallChoice ${LANG_ENGLISH} "Version $OldVersion is installed in$\r$\n$OldDir$\r$\n$\r$\nUninstall it and install ${VERSION}?$\r$\nThis disconnects the device and removes its local sign-in. You will need to sign in again. Back up personal files from the old folder first.$\r$\nChoose No to keep the current version and exit."

LangString QuitFirst ${LANG_SIMPCHINESE} "请右键系统托盘图标，退出组网客户端后重试。仅关闭窗口可能仍在后台运行。"
LangString QuitFirst ${LANG_ENGLISH} "Right-click the tray icon, quit IsletLink and retry. Closing its window may leave it running."

LangString UnknownService ${LANG_SIMPCHINESE} "无法核实旧版网络服务的归属。未卸载旧版，请检查系统中的 Tailscale 服务。"
LangString UnknownService ${LANG_ENGLISH} "Could not verify ownership of the existing service. Nothing was uninstalled. Check the Windows Tailscale service."

LangString Preserved ${LANG_SIMPCHINESE} "保留网络服务和设备登录状态。"
LangString Preserved ${LANG_ENGLISH} "Keeping the network service and device sign-in."

LangString Removing ${LANG_SIMPCHINESE} "正在卸载旧版本 $OldVersion…"
LangString Removing ${LANG_ENGLISH} "Uninstalling version $OldVersion…"

LangString OldRemovalFailed ${LANG_SIMPCHINESE} "旧版卸载未完成，已停止安装。请关闭相关程序，必要时重启 Windows 后重新运行安装包。"
LangString OldRemovalFailed ${LANG_ENGLISH} "Setup stopped because the previous version could not be removed. Close related apps and restart Windows if needed, then retry."

LangString Removed ${LANG_SIMPCHINESE} "旧版已卸载。"
LangString Removed ${LANG_ENGLISH} "Previous version uninstalled."

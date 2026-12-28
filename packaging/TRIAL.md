# 屿连试用包

只需安装与你的设备对应的文件。先通过受信任渠道核对 SHA256SUMS.all，Linux 上可在此目录运行 `sha256sum -c SHA256SUMS.all`。校验和用于核对内容，不能独立证明发布者身份。本地试用包不含个人站点配置或业务数据。

| 设备 | 使用哪个文件 | 怎么安装 |
| --- | --- | --- |
| Ubuntu 24.04 amd64 | `perceptleap-net_amd64.deb` | 在此目录运行 `sudo apt install ./perceptleap-net_amd64.deb`，完成后从托盘退出旧界面并重新打开 |
| Windows x64 | `PerceptLeap-Net-Setup-x64.exe` | 退出旧客户端，运行安装程序，已有安装选择原地升级以保留配置。外层安装器未签发 Windows 发布者签名 |
| Android 8+ ARM64 | `IsletLink-Android-版本号-arm64.apk` | 将 APK 传到手机安装。原地升级要求同一签名，遇到签名不符先核实来源，勿直接卸载 |
| Linux 业务服务器 | `isletlink-native-linux-amd64.tar.gz` | 在专用目录解压，核对包内清单后执行 `sudo ./install.sh`。首次接入用 `sudo isletctl join app-one`，按需替换名称。不要与桌面端安装在同一主机上 |
| Docker 业务入口 | `agent-版本号/` 整个目录 | 复制该目录的三个文件，以 root 在该目录执行 `bash install-agent.sh https://net.example.org app-one islet-edge 443=web:8443`，先替换站点和真实的 TLS 目标 |
| NAS 上的 HTTP 应用 | `IsletLink-NAS-HTTPS.tar.gz` 及配套 Docker Agent | 阅读 `NAS.md`，解压模板并配置独立网络。模板启动时需要固定摘要的 Caddy 镜像 |

## 语言 / Language

默认跟随系统。电脑在初次接入界面或「设置 → 常规 → 语言」切换，手机打开「设置 → 语言」。命令行可设置 `ISLETLINK_LANG=en`。

To switch to English, use the language menu on the desktop welcome screen or open Settings → General → Language (设置 → 常规 → 语言). On Android, open Settings → Language (设置 → 语言). Your device stays paired.

## 加入已有站点

1. 在已设置的主设备打开「我的网络 → 添加设备」。
2. 在新设备粘贴组网码，安卓手机也可以扫描同一个二维码。主设备核对申请后点击「允许加入」。
3. 电脑或手机连接后会显示私网地址。服务器还需管理员按目标端口授权。请用获准设备验证真实应用。已有身份不必重新配对。

## 本次新功能

- 「我的网络 → 访问策略」供站点管理员管理个人设备、服务器与分组。原互联策略保持不变。切换个人设备模式会影响全站，先规划必须放行的方向和端口。撤权会限制新连接，已有连接可能继续传输。需立即中止时，请同时在业务服务中断开会话。
- 「我的网络 → 私网服务」按设备授权列出已登记应用。登记服务不会自动开放端口。新版配对的安卓手机可免登录读取目录，旧设备仍可直接使用私网地址。
- 设备丢失时，在另一台同账号电脑的设备详情中挂失，并分别检查身份服务和业务应用的登录会话。在「设置 → 账号与安全」查看安全记录。
- 网络引擎和后台服务独立运行。连接中断时查看网络概览与端口诊断。主动断开、身份过期或授权被收回需要分别处理。Docker 服务器可在 Agent 目录使用 `./serverctl keepalive status` 查看可选的链路保活配置，说明见 NAS.md。

出现问题时先记录版本、系统、设备编号、操作与提示时间。请勿发送私钥、组网码、登录凭证、二维码、完整日志或备份。

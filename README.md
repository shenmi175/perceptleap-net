# IsletLink | 屿连

**把电脑、手机和服务器接入自己的私网。** 屿连为设备分配私网地址和域名。你可以用原来的浏览器、SSH 客户端或同步软件访问获准的服务，应用继续管理自己的账号和数据。

**用 AI 帮你部署** · [复制给 Codex、Claude Code 或 Gemini CLI](docs/ai-deploy.md) · [代理工作指南](AGENTS.md) · [项目事实与选型](llms.txt)

[加入已有网络](docs/getting-started.md) · [自建站点](server/README.md) · [接入服务器](docs/servers.md) · [下载](https://github.com/shenmi175/perceptleap-net/releases) · [从源码构建](docs/build.md) · [排查问题](docs/troubleshooting.md)

> 本仓库提供自建软件，没有公共登录站点。手上已有组网码或二维码？直接安装客户端即可。第一次自建需要自己的域名、Linux 控制服务器和独立的 Authentik 实例。

## 从这里开始

| 你想做什么 | 第一步 | 完成标志 |
| --- | --- | --- |
| 加入朋友或团队的网络 | [选好安装包，粘贴组网码或扫码](docs/getting-started.md#加入已有网络) | 主设备批准后，本机显示私网 IP |
| 从零搭建自己的网络 | [配置域名、身份认证和控制服务](server/README.md) | 部署检查输出站点指纹，首台电脑登录成功 |
| 让另一台电脑或手机加入 | [指定主设备并添加设备](docs/pairing.md) | 双方设备列表更新，新设备上线 |
| 从外部访问自己的服务器 | [选择原生网卡或 Docker 服务映射](docs/servers.md) | 指定设备能访问业务端口，其他设备无额外权限 |
| 查看网络质量 | [在设备详情检查端口、测速与 MTU](docs/net-01-07.md) | 看到带时间的检测结果 |
| 管理访问范围 | [配置终端、服务器和分组](docs/infrastructure-035.md) | 权限矩阵与实际访问结果相符 |
| 从私网访问 NAS 应用 | [部署 HTTPS 网关](docker/nas/README.md) | 通过私网域名验证证书，获准设备能打开应用 |
| 设备丢失 | [从另一台电脑挂失并检查安全记录](docs/infrastructure-035.md#设备丢失怎么办) | 旧节点已移除，应用会话已单独复核 |

## 下载与平台

**[屿连 v0.37.0](https://github.com/shenmi175/perceptleap-net/releases/tag/v0.37.0)** · **[Docker Agent 0.8.0](https://github.com/shenmi175/perceptleap-net/releases/tag/agent-v0.8.0)** · [历史版本](https://github.com/shenmi175/perceptleap-net/releases)

本版重构了 [Android 客户端](mobile/android/README.md)。手机底部可切换「网络、设备、服务、设置」。从 v0.36.0 升级，请用右上角「设置 → 检查更新」，或下载同签名 APK 直接覆盖。无需卸载，也无需重设站点。新版入口在「设置 → 软件更新」。

各端提供[简体中文和英文](docs/localization.md)。已部署 v0.36.0 的站点升级手机无需改服务器。更早的站点如需[访问策略、设备挂失和私网服务目录](docs/infrastructure-035.md)，请先备份并更新[设备服务](server/devices/README.md)。首次安装无需单独提供 `site.json`。

| 平台 | 文件 | 适用场景 |
| --- | --- | --- |
| Ubuntu 24.04 amd64 | [`perceptleap-net_amd64.deb`](https://github.com/shenmi175/perceptleap-net/releases/download/v0.37.0/perceptleap-net_amd64.deb) | [桌面、主设备与网络管理](docs/getting-started.md) |
| Windows x64 | [`PerceptLeap-Net-Setup-x64.exe`](https://github.com/shenmi175/perceptleap-net/releases/download/v0.37.0/PerceptLeap-Net-Setup-x64.exe) | [桌面、主设备与网络管理](docs/getting-started.md) |
| Android 8+ ARM64 | [`IsletLink-Android-0.37.0-arm64.apk`](https://github.com/shenmi175/perceptleap-net/releases/download/v0.37.0/IsletLink-Android-0.37.0-arm64.apk) | [手机主动访问私网服务](mobile/android/README.md) |
| Linux amd64 + systemd | [`isletlink-native-linux-amd64.tar.gz`](https://github.com/shenmi175/perceptleap-net/releases/download/v0.37.0/isletlink-native-linux-amd64.tar.gz) | [让宿主机拥有私网网卡](native/README.md) |
| Linux amd64 + Docker Compose v2 | [Docker Agent 安装脚本与离线包](https://github.com/shenmi175/perceptleap-net/releases/tag/agent-v0.8.0) | [只共享指定的 TCP 服务](docker/agent/SERVER.md) |
| NAS 上的 HTTP 应用 | [`IsletLink-NAS-HTTPS.tar.gz`](https://github.com/shenmi175/perceptleap-net/releases/download/v0.37.0/IsletLink-NAS-HTTPS.tar.gz) | [通过 Docker Agent 和 HTTPS 网关接入](docker/nas/README.md) |

安装前请核对对应清单。下载[屿连 SHA256SUMS](https://github.com/shenmi175/perceptleap-net/releases/download/v0.37.0/SHA256SUMS) 或 [Docker Agent SHA256SUMS](https://github.com/shenmi175/perceptleap-net/releases/download/agent-v0.8.0/SHA256SUMS)。Windows 安装程序没有 Authenticode 发布者签名。

当前未提供 iOS、iPadOS 或 macOS 自有安装包。Linux 桌面和原生 Agent 请选择其一。旧包名和目录沿用 PerceptLeap Net，方便原地升级。

## 网络如何工作

```mermaid
flowchart TB
    A["独立 Authentik"] -->|账号认证| B["Headscale 与设备服务"]
    B -->|设备与策略| C["电脑 / 手机"]
    B -->|设备与策略| D["另一台电脑 / 服务器 Agent"]
    C <-->|优先直连| D
    C <-->|直连不可用| E["自建 DERP"]
    E <--> D
```

控制服务器负责注册、下发网络信息与策略。业务流量优先在设备间直接传输，必要时使用自建中继。默认部署模板关闭公共 DERP 列表。部署控制服务不会自动让该主机成为业务节点。

## 运维与开发

- [站点部署与更新](server/README.md) · [设备服务、单点登录与 API 密钥轮换](server/devices/README.md)
- [加密备份和离线恢复](server/backup/README.md) · [主设备换机与丢失处理](docs/pairing.md)
- [构建、验证与更新包签名](docs/build.md) · [版本记录](docs/history.md) · [网络基础设施设计](docs/network-extension-plan.md)

自建仍可能产生外部请求。构建需下载依赖，部署涉及 DNS 与证书服务，手动或自动检查更新会联系 GitHub。组网码、二维码、站点私钥、身份目录和备份都应妥善保管。提交问题前请先[清理诊断信息](docs/troubleshooting.md)。

本项目基于 [Headscale](https://github.com/juanfont/headscale)、[Tailscale](https://github.com/tailscale/tailscale)、[Electron](https://github.com/electron/electron) 和 [Headscale UI](https://github.com/munmunmiao/headscale-ui) 等开源项目独立开发，与上游产品无官方关联。原创代码采用 [MIT 许可证](LICENSE)，第三方组件和商标遵循各自的许可。

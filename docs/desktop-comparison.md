# v0.9.0 桌面体验和权限对照

本次核对客户端、个人设备 API、安装器和网络策略。下表中的建议不改变已部署的管理员权限。

| 场景 | 上游或同类方案 | 屿连现状与建议 |
| --- | --- | --- |
| 设备发现 | [Tailscale Windows 客户端](https://tailscale.com/blog/windows-gui-features-1106)提供设备搜索、DNS 名与双栈地址。[NetBird](https://docs.netbird.io/get-started/install)支持从托盘连接。 | 托盘提供连接、复制和跳转。「我的网络」按节点 ID 合并网络映射和个人设备记录，在详情内按权限显示操作。账号与帮助移到设置。 |
| 登录 | [Tailscale](https://tailscale.com/docs/features/access-control/key-expiry)分别管理设备密钥和控制台会话，浏览器控制台会话为 30 天。[Headscale](https://headscale.net/development/ref/configuration-options/)可单独设置节点到期时间。 | 当前节点默认 90 天，个人管理会话取 30 分钟和 ID 令牌剩余有效期的较短值。后者是项目选择。应用内先尝试静默授权，过期时允许只读浏览。系统浏览器有独立登录状态。若要跨重启保持管理权限，建议用身份服务支持的可撤销会话和系统凭据存储，避免保存密码。 |
| 改名、备注、删除 | [Tailscale 角色表](https://tailscale.com/docs/reference/user-roles)将机器写操作授予 Owner、Admin 和 IT admin。 | 允许用户自助管理同一 OIDC 主体的个人设备，权限范围比普通成员更宽。保留服务端归属校验、共享节点隔离和变更冲突检查。备注仅影响设备显示和搜索，改名影响 MagicDNS。 |
| 删除在线设备 | [Tailscale 移除设备](https://tailscale.com/docs/features/access-control/device-management/how-to/remove)确认后立即断开目标设备，未要求预先离线。 | 允许确认后移除其他在线设备。断开本机组网后，凭已验证的账号和本机身份仍可管理个人设备。地址被策略引用时需管理员先处理。 |
| 网络可见性 | [Tailscale 选择器](https://tailscale.com/docs/reference/targets-and-selectors)支持 autogroup:self 和标签。 | 显示引擎网络映射中的跨账号节点及普通 NAS。共享设备只读，专用标签仅补充用途说明。 |
| 卸载与重装 | [Tailscale](https://tailscale.com/docs/features/access-control/device-management/how-to/remove)卸载客户端后保留服务器记录。 | 保留原身份和彻底清除分别处理。禁止按同名主机自动删除旧记录。Windows 保留模式仍占用专用服务名，计划改用受保护的身份备份。 |
| DNS、后台连接、更新 | 各系统的服务管理方式不同。 | 保留 DNS 诊断、Windows 无人值守确认和手动检查更新。检查更新会访问 GitHub。Linux 发现磁盘版本变化时，托盘提示重启桌面，避免驻留旧进程。 |

## 验证

运行 node --test tests/*.test.js。使用 Playwright 和隔离 Electron 依次运行 tests/session.cjs、tests/devices.cjs、tests/settings.cjs、tests/recovery.cjs。测试使用临时会话和模拟设备，无需真实账号。首次部署和令牌轮换见[设备管理服务](../server/devices/README.md)。

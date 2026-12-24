# 安装与连接排查

[首页](../README.md) / [客户端指南](getting-started.md) / 排查问题

先判断故障在哪一层。一个节点显示在线，仅代表控制面收到了连接信息。能否打开应用还取决于访问规则、主机防火墙、服务监听和应用本身。

| 看到的现象 | 先检查 | 下一步 |
| --- | --- | --- |
| 安装后仍显示旧版本 | 安装包内部版本、当前进程是否仍驻留托盘 | 完全退出后重新打开。Ubuntu 用下方命令比对版本 |
| 首次打开要求站点文件、编号或 PIN | 安装了旧客户端或旧版 Agent | 对照发布附件和[当前接入流程](getting-started.md)，不要复制其他设备的身份目录 |
| 指纹不一致 | 输入的组网域名、可信管理机上的 `./deploy.sh check` | 暂停接入，核对域名、证书和站点公钥，保留原配置 |
| 登录成功但管理页面无权限 | 当前账号、net-users、主设备身份、管理会话 | 核对 [OIDC 双回调与专用流程](../server/README.md#2-对接独立-authentik)。仅配对的终端没有账号会话 |
| 看不到访问策略 | 该账号是否单独获得服务器管理权限 | [核对 fleet-admin](servers.md#授予服务器管理权限)，刷新管理会话 |
| 组网码没有响应 | 是否粘贴完整域名和码、邀请是否仍在五分钟内、主设备是否在线且解锁 | 已批准时先查目标设备状态。没有批准才重新生成一次 |
| 服务器停在已批准 | Agent 是否完成启动、注册与首次上报 | 检查下方原生或 Docker 状态。不要重复删除身份和注册 |
| 重新安装后出现同名设备 | 节点编号、IP 和注册时间 | 保留正在使用的节点，先撤销旧授权，再移除旧设备 |
| 在线但路径待确认 | 是否有近期流量或实际探测结果 | 运行测试连接。空闲时缺少路径证据不能直接判为掉线 |
| IP 可用，域名打不开 | 私网 DNS 开关、系统解析地址、是否使用了正确后缀 | 对比客户端地址与 DNS 诊断。只发布 IPv4 时无需强制补 AAAA |
| 端口被拒绝或超时 | 目标服务监听、双方防火墙、协议方向、访问矩阵 | 先从目标主机确认应用正常，再由授权设备检查实际端口 |
| Docker 映射健康但打不开 | 容器别名、内部端口、TCP 映射、授权、HTTP 或 HTTPS | 在客户端访问 Agent 的入口端口，核对业务登录与证书 |
| 测速无响应 | 对端是否原生 Agent、是否配置 check-peer 与两条规则 | [按需启用响应端](net-01-07.md#启用原生响应端)。业务访问无需打开测速端口 |
| Android 自动断开 | 系统 VPN 授权、另一 VPN、强制停止或电池限制 | 重新打开客户端，确认系统 VPN 已连接，再测试目标服务 |

## 本机只读检查

以下命令按平台选择。把示例域名和端口换成实际已授权的目标。不要为了排障先关闭防火墙、清空身份或重置整站策略。

### Ubuntu 桌面

```bash
dpkg-query -W perceptleap-net
systemctl is-active perceptleap-net.service "isletlink-agent@$(id -u).service"
getent ahostsv4 app-one.mesh.example.org
```

首次配置前后台服务可能尚未运行。安装提示 `_apt` 无法读取用户目录中的文件时，先看安装命令退出状态和已安装版本，再判断是否失败。

### Windows PowerShell

```powershell
Get-Service -Name Tailscale,IsletLinkAgent
Resolve-DnsName app-one.mesh.example.org
Test-NetConnection -ComputerName app-one.mesh.example.org -Port 22
```

本项目使用名为 Tailscale 的 Windows 引擎服务。只有服务名不能判断是否装了第二套桌面程序。未完成站点配置时引擎可能处于禁用状态。

### Linux 原生服务器

```bash
sudo isletctl status
ip -brief address show islet0
sudo ss -lnt
sudo journalctl -u isletlink-native -n 30 --no-pager
```

原生服务默认不改宿主机 DNS。运行 `sudo isletctl resolve 目标设备名` 查看网络引擎可见的地址。仅绑定 127.0.0.1 的应用无法直接通过宿主机私网 IP 访问。

### Docker 服务器

以 root 在对应安装目录执行，替换节点名。

```bash
cd /opt/isletlink-agent-app-web
./serverctl status
./serverctl check
./serverctl logs
```

身份已经存在时，确认配置后使用 `./serverctl up`。尚未配对才使用 `./serverctl join`。不要用删除卷的方式重试。

### 控制服务器

在有正确 local.json 的管理机仓库根目录运行 `./deploy.sh check`。它会重新渲染本机 .local/，远端只读。若本地源码与线上版本不同，先核对版本差异。以下是脚本对外部访问的预期结果。

| 路径 | 请求 | 结果 |
| --- | --- | --- |
| `/health` | GET | 200 |
| `/_islet/devices/health` | GET | 200 |
| `/api/v1/node` | GET | 404，公网管理 API 被隔离 |
| `/_islet/devices/v1` | 未登录 POST | 401，要求认证 |

## 提交问题前

请提供客户端和服务版本、系统与架构、复现步骤、发生时间和时区、直连或中继、预期与实际表现、已做的检查。把域名、账号、设备名、地址和节点号换成一致的代号。只摘录必要的错误行。不要上传完整日志、二维码、组网码、凭据、浏览器会话、站点配置、备份或状态目录。

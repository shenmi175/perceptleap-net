# IsletLink Agent 0.8.0 · DXP2800 / Linux amd64

**已有屿连主设备时，优先使用 [SERVER.md](SERVER.md) 中的组网码接入。** 可将 NAS 网关作为目标映射到 `443=islet-gateway:8443`，由桌面控制获准来源。离线安装时把 [0.8.0 安装脚本和压缩包](https://github.com/shenmi175/perceptleap-net/releases/tag/agent-v0.8.0)放在同一目录。下方另列单用途、手工分配标签的兼容方案。

选择需要的角色，独立部署。只提供私网 TCP 入口，无桌面、文件队列或 SDK 依赖。使用非 root 用户 65532、只读根文件系统、用户态组网引擎。无需 TUN、特权模式、NET_ADMIN、Docker socket 或应用数据目录。

| 项目 | 入口 | 目标 |
| --- | --- | --- |
| compose.yaml | tag:islet-app 的 TCP 443 | 同一 Docker 网络中的 APP_TARGET，例如 proxy:8443 |
| compose.host.yaml | tag:islet-storage 的 TCP 445 | NAS 回环地址 127.0.0.1:445 |

应用入口原样转发 TCP，TLS 由目标反向代理终止。请核对私网域名、证书与登录回调，勿将应用的明文 HTTP 端口当成 TLS。存储入口使用 host 网络命名空间访问本机 SMB，要求 NAS 的 SMB 服务允许在回环地址连接。不要为了测试打开公网端口。代理后的 NAS 看到的是本机来源，请禁用匿名共享，保留 SMB 登录和目录权限。不要依赖 NAS 的客户端源 IP 白名单。该模式不创建宿主机虚拟网卡、不开放 UGOS 后台、不支持 NAS 主动通过虚拟网卡访问其他设备。两个 Compose 文件分别运行，不要合并。

## 1. 准备镜像

离线包在 NAS 的独立项目目录解压，核验外层 SHA256SUMS 后再核验包内文件。UGOS 可在 Docker 镜像管理中导入 isletlink-agent.tar，也可以执行以下命令。

```bash
sha256sum -c SHA256SUMS
docker load -i isletlink-agent.tar
cp example.env .env
mkdir -p credentials/app credentials/storage
chmod 700 credentials
```

填写 .env 的 CONTROL_URL，须为真实的自建 Headscale HTTPS 地址。两个节点分别取稳定名称。请用新建目录保管凭据，避免 NAS 自动同步、索引或通过 SMB 共享该目录。UGOS 项目界面需要正确加载 .env，必要时在项目变量中单独填写。应用模式需将 TLS 后端和 Agent 加入同一专用的可出站 Docker 网络，避免给后端配置对外 ports。仅允许单段 Docker 服务名和数字端口。该网络必须可以解析并访问控制端。

## 2. 注册

在管理机先完成仓库 access/README.md 所述的策略规划。初始空授权不会开放 NAS。不要在已投产的网络重跑 bootstrap.sh。检查策略生效并确认标签与角色一致，按需创建一次性、短期、单标签预授权密钥。以下命令在已配置的管理机 .local 目录执行，避免在终端回显密钥。

```bash
umask 077
./hs preauthkeys create --tags tag:islet-app -e 5m > app.key
./hs preauthkeys create --tags tag:islet-storage -e 5m > storage.key
```

只执行需要的命令。通过安全通道分别传到 NAS 项目目录的 credentials/app/auth.key 和 credentials/storage/auth.key。受限父目录 credentials 只供管理员访问。容器中的 UID 65532 必须有权读取对应子目录和文件，例如在 NAS 管理终端执行以下命令（仅对所选角色操作）。不要使用可复用密钥，不要把密钥填进 .env、Compose 或镜像。

```bash
sudo chown 65532:65532 credentials/app credentials/app/auth.key
sudo chmod 700 credentials/app
sudo chmod 400 credentials/app/auth.key
```

## 3. 启动和检查

应用项目在启动前先确认 APP_NETWORK 已存在，并且 APP_TARGET 在该网络中有对应的 DNS 服务名。下面只启动应用项目。

```bash
docker compose -f compose.yaml config --quiet
docker compose -f compose.yaml up -d
docker compose -f compose.yaml ps
docker compose -f compose.yaml logs --tail 15
docker compose -f compose.yaml exec agent tailscale --socket=/tmp/engine.sock ip
```

只启动存储项目时执行以下命令。确认已为存储角色准备相应权限的文件。

```bash
docker compose -f compose.host.yaml config --quiet
docker compose -f compose.host.yaml up -d
docker compose -f compose.host.yaml ps
docker compose -f compose.host.yaml exec storage tailscale --socket=/tmp/engine.sock ip
```

出现 Ready 且健康检查通过后，删除对应 auth.key 以及管理机上的临时密钥，保留空凭据目录。健康检查覆盖节点在线、控制端、标签和转发配置，不保证后端服务可用。用授权和未授权设备分别验证实际访问，再重建容器核对节点身份。应用用浏览器访问对应私网域名，SMB 用户使用私网 IP 和 NAS 账号登录。普通应用无需安装额外插件。

## 4. 生命周期与故障处理

- 容器使用 unless-stopped。每个角色有独立的命名卷。项目名和卷名必须保持一致。备份前停止节点并限制备份访问，卷含设备身份。不要将同一卷同时挂到两台实例，升级及回滚均保留卷，禁止使用 down -v。
- 引擎状态绑定控制地址、角色、名称及后端。配置错配时拒绝启动，先恢复原配置。需要换站或换角色时先撤销旧节点，再用新卷和新密钥注册。标签错误或密钥到期应检查控制端，禁止循环签发密钥。
- 用上一版本镜像配合对应 Compose 及原卷回滚。网络撤权后确认新连接被拒绝，若需立即终止存量会话，同时在目标服务关闭会话。存储权限按私网地址管理，释放节点地址前务必撤权。
- 状态长期停在 NeedsLogin 时查看控制端、密钥有效期和文件权限。未启用公共 DERP 回退，仍需管理员确保自建控制端的中继列表符合要求。

## 源码构建

在仓库根目录执行 docker/agent/build.sh 和 docker/agent/package.sh。构建机需安装 Go 1.24 或更高版本、Docker、curl、dpkg-deb。脚本检查固定版本 Linux 引擎及许可哈希、基础镜像的本地内容 ID。预先准备 python:3.10-slim-bookworm 的 amd64 镜像。如有变更，独立核验来源及摘要后通过 ISLETLINK_BASE_ID 显式指定批准的 sha256 内容 ID。构建上下文只包含 Go Agent、引擎、许可、Dockerfile 和入口脚本。离线包目录为 dist/agent-0.8.0。

## 后台监测

镜像内的 Go 服务与桌面版共用调度、引擎适配、恢复和 SQLite 模块。每个容器使用自己的 /state/isletlink 目录。在 .env 设置 ISLET_MONITOR=1 可轮询网络策略允许的在线节点，ISLET_HISTORY=1 可保存 24 小时原始记录及最长 30 天汇总。两项默认关闭，关闭历史会清空监测记录。容器不检查桌面更新。重建容器使配置生效。通过以下命令读取本地健康摘要，不会输出密钥或地址。

```bash
docker compose exec -T $(docker compose config --services | head -1) isletlink-agent container-status
```

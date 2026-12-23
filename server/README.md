# 屿连云端部署

[可选的服务器自动备份](backup/README.md)需独立安装，默认关闭。

适用于单台 Linux 组网服务器和已有的独立 Authentik 实例。两者可以不在同一台主机上。部署屿连时无需克隆其他业务仓库。本文中的 `./deploy.sh` 都从**仓库根目录**执行。

| 组件 | 本仓库维护的位置 | 运行位置 |
| --- | --- | --- |
| Headscale、内置 DERP/STUN、Headscale UI | [compose.yaml](compose.yaml)、[config.yaml](config.yaml)、[install.sh](install.sh) | /opt/perceptleap-net |
| 站点 HTTPS 及管理接口隔离 | [http.conf](http.conf)、[https.conf](https.conf)、[设备路由](devices/location.conf) | Nginx |
| 设备管理、OIDC 会话、站点签名 | [devices/](devices/)、[安装脚本](devices/install.sh) | /opt/isletlink-devices |
| 屿连 OIDC 应用、回调、单点登录流程 | [应用注册](identity/register.py)、[已有应用回调](devices/callback.py)、[专用流程](devices/sso.py) | 在现有 Authentik 中执行 |
| 初始策略、NAS 扩展 | [bootstrap.sh](bootstrap.sh)、[访问策略](../access/README.md)、[Docker Agent](../docker/agent/README.md) | Headscale 数据库和独立的 NAS 主机 |

## 1. 准备环境

管理机使用 Linux、Bash、Python 3.10+、Node.js 22.17+、npm、OpenSSH、GNU tar 和 sha256sum。服务器使用 Docker Compose v2、Nginx、Certbot、curl、OpenSSL、flock、UFW 和 GNU 工具。需要可通过 SSH 执行 root 操作的已核验主机别名。预留 TCP 80/443、UDP 3478，允许证书签发和镜像下载。仅在环回地址使用 TCP 18780–18783。多站点共用 Nginx 时核对域名和配置文件名没有冲突。

```bash
cp config.example.json local.json
# 编辑 local.json，替换所有示例值
./deploy.sh plan
```

| 字段 | 说明 |
| --- | --- |
| network | 组网域名，A 记录直连服务器，关闭 CDN 代理 |
| identity | 可通过 HTTPS 访问的 Authentik 域名 |
| magic_dns | 私网 DNS 后缀，不能覆盖组网域名 |
| ipv4 | 服务器网卡实际绑定的公网 IPv4 |
| ssh_host | 管理机 SSH 配置中的别名 |
| derp_region、derp_name | 可选的中继短代码和显示名，默认 priv、Private Relay |

`plan` 不连接服务器。每次部署都会重新渲染 `.local/`，修改源模板或 local.json 才能持久生效。不要提交 local.json、.local、服务数据、备份、私钥或任何凭据。客户端直接通过登录入口发现站点。解压源码若失去执行权限，先执行 `chmod +x deploy.sh admin.sh hs`。

## 2. 对接独立 Authentik

新建站点可以用管理界面或下方注册脚本，两者选一。已有站点请保留现有应用、用户及密钥。只缺设备回调时使用[追加回调步骤](devices/README.md#手动部署)。

- 建立机密 OAuth2/OIDC 提供方，客户端 ID 和应用 slug 都用 `perceptleap-net`。使用授权码、RS256 签名、PKCE S256、openid 与 profile 范围。Issuer 应为 `https://身份域名/application/o/perceptleap-net/`。
- 添加两条严格匹配的授权回调，分别为 `https://组网域名/oidc/callback` 和 `https://组网域名/_islet/devices/callback`。
- 将应用访问限定在 net-users 组，确保 profile 映射提供 groups。明确检查已有同名组的成员，按需添加获准用户并验证邮箱。
- 组网服务器须有 `/opt/perceptleap-net/secrets/oidc`，内容为相同的客户端密钥。目录权限 0700，文件权限 0600，确保 Headscale 可读取。不要在命令行参数、聊天或日志中传递密钥。

### 可选的自动注册

脚本按 Authentik 2026.11 的模型编写，依赖默认流程、签名证书和范围映射。备份身份数据库后，在新站点使用。脚本不会创建用户或将任何用户自动加入组。发现已有应用设置不符时停止，不覆盖密钥。

在组网服务器上为**新应用**生成密钥一次。已有应用应安全写入原密钥，跳过生成。

```bash
install -d -m700 /opt/perceptleap-net/secrets
(umask 077; set -C; openssl rand -hex 40 > /opt/perceptleap-net/secrets/oidc)
```

将管理机上的 `.local/server/identity/register.py` 和 `.local/server/devices/sso.py` 传至身份主机受限目录，例如 /root/islet/。若分机部署，通过安全通道提供同一密钥文件并替换下方路径。进入 Authentik 的 Compose 目录执行：

```bash
set -eo pipefail
{ cat /opt/perceptleap-net/secrets/oidc; echo; cat /root/islet/register.py; } |
  docker compose exec -T server ak shell -c 'import sys;secret=sys.stdin.readline().strip();exec(sys.stdin.read())'
docker compose exec -T server ak shell -c 'import sys;exec(sys.stdin.read())' < /root/islet/sso.py
# 检查通过后应用屿连专属流程
docker compose exec -T server ak shell -c 'import sys;MODE="apply";exec(sys.stdin.read())' < /root/islet/sso.py
```

手工创建应用后也可单独执行最后两条 SSO 命令。详见[流程检查与回滚](devices/README.md#应用内单点登录)。独立身份服务的部署和升级由其管理员负责。

## 3. 首次上线

管理机执行 `./deploy.sh all`。该命令先在管理机按锁文件安装纯 JS 依赖，再通过 SSH 部署控制端和设备服务。设备服务首次创建专用 Headscale API 密钥，有效期 90 天。更改 OIDC 密钥或轮换 API 密钥请参阅[运行和回滚](devices/README.md#运行和回滚)。

**仅在确认是全新空库时**，在组网服务器执行一次 `bash /opt/perceptleap-net/bootstrap.sh`，创建 owner、设置同账号互访策略并添加 STUN 防火墙规则。已有站点禁止重复执行此步，会覆盖当前数据库策略。

回到管理机运行 `./deploy.sh check`。检查比对控制端、设备服务、路由和应用源码的校验值，通过 SSH 从服务器公钥计算指纹，再从公网核验签名和身份域名。两个健康端点应返回 200，管理 API 返回 404，未登录设备请求返回 401。不会读取或覆盖业务策略、用户数据或会话。它不验证用户登录、密钥剩余期限或实际设备互通。

第一台电脑选择「服务器配置」，输入组网域名和通过可信管理机得到的 SHA-256 指纹，登录并确认本机。原站点没有指纹时，客户端会引导重新验证。在线同步成功后再执行 check，应显示 enrolled。后续电脑选择「账号登录」，输入 `用户名@组网域名`。请核对域名，新电脑的首次发现依赖 HTTPS 和系统 CA。

## 4. 日常更新

| 管理机命令 | 行为 |
| --- | --- |
| `./deploy.sh plan` | 本地生成模板。不带参数时也只生成模板 |
| `./deploy.sh check` | 只读检查线上部署，文件不匹配时列出差异路径并退出 |
| `./deploy.sh devices` | 仅更新设备服务及对应 Nginx 路由，保留数据和密钥，重启会使临时管理会话失效 |
| `./deploy.sh control` | 更新控制端、内置 DERP 和后台，重建容器，可能短暂断网 |
| `./deploy.sh all` | 依次更新两组服务，分别处理故障 |
| `./.local/admin.sh` | 打开 SSH 隧道后访问 http://127.0.0.1:18782/ |

控制台需要短期管理密钥。在另一个终端执行 `./.local/hs apikeys create -e 8h`，服务器地址填 `http://127.0.0.1:18782`。仅在本机控制台中使用该密钥。

上线前备份控制端数据库、私钥、OIDC 凭据、设备服务 data 和 secrets。设备脚本在 /opt/isletlink-devices/backup-devices.* 保存停机数据快照、原应用和路由，更新失败时尝试恢复原应用及路由，保留当前数据。控制端在 /opt/perceptleap-net/backup-control.* 备份已有 Compose、配置和 Nginx 站点文件，必要时手工恢复后重新创建容器并测试 Nginx。脚本不会自动回滚数据库或身份服务。将备份加密保存到独立介质，成功更新时保留最近两份已有完成标记的设备服务快照和三份带完成标记的控制端快照，已成功部署的设备服务暂存目录会自动清除。失败目录和没有完成标记的历史文件须人工核查。

在本地用 `bash tests/deploy.sh` 检查模板渲染和模拟部署回滚。用 `node --test tests/*.test.js` 验证客户端逻辑。设备服务的集成测试见[开发说明](devices/README.md)。

# 个人设备服务

本模块单独运行一个容器，共用既有 Authentik OAuth2 应用。桌面不持有管理员 API 密钥。服务在内网使用 Headscale 管理密钥，该密钥本身有全局管理权限，需按管理员凭据保护。只在专用主机目录部署，禁止把 secrets、data 或渲染后的配置提交到 Git。

## 推荐部署

从仓库根目录按照[云端部署指南](../README.md)完成首次部署。已有站点执行 `./deploy.sh devices` 和 `./deploy.sh check`。以下手动流程仅供排查或特殊环境使用，自动部署完成后无需重复执行。

0.35.0 增加全站终端策略、服务目录、安全记录和挂失。参阅[使用与回退](../../docs/infrastructure-035.md)。这些数据存于原有的 devices.db 和 pairing.db。仅在新增授权或切换模式时修改 Headscale 策略。升级不会自动创建服务入口或开启仅按规则放行。部署时只在代理配置改变时重载 Nginx，保留最近两次成功部署的本地回退副本，容器停止前等待在途请求完成。

## 手动部署

1. 完成主项目站点配置和 Headscale 部署。确认 Headscale 0.29.8 已初始化数据库策略，服务名为 headscale，Docker 网络为 perceptleap-net_default。已有 Authentik 应用应使用 RS256 并通过 profile 提供 groups，允许 net-users。OIDC 主体标识须与 Headscale 一致。
2. 仓库根目录执行 python3 configure.py。使用 Node 22.17 或兼容版本在 server/devices 运行 npm ci --omit=dev --ignore-scripts 和 npm test。在隔离的 Docker 环境从仓库根目录运行 bash tests/devices-lab.sh，所需引擎和控制端缓存见测试脚本。实验使用临时账号和模拟的 OIDC 归属，真实调用控制端。
3. 以 root 创建权限 0700 的 /opt/isletlink-devices。复制 .local/server/devices 下的 compose.yaml、callback.py、location.conf 至此。创建 app 子目录，复制 server/devices 下的所有顶层 .mjs 文件（包括 discovery、audit、catalog、peers 和 retire 等模块）和 node_modules 到 app，确保容器用户可读。无需复制测试文件。
4. 在身份服务 Compose 目录执行以下命令。脚本只追加准确匹配的回调地址，保留原有注册回调。重新配置身份应用后核对两个回调是否仍存在。

```sh
docker compose exec -T server ak shell -c 'import sys;exec(sys.stdin.read())' </opt/isletlink-devices/callback.py
```

5. 首次启动时在组网服务器以 root 执行以下命令。若使用不同主机或目录，请相应调整。独立管理服务的 OIDC 密钥副本在轮换时也需同步。

```sh
set -eu
umask 077
cd /opt/isletlink-devices
install -d -m700 -o 65432 -g 65432 data secrets
install -m400 -o 65432 -g 65432 /opt/perceptleap-net/secrets/oidc secrets/oidc
test ! -e secrets/headscale
(cd /opt/perceptleap-net && docker compose exec -T headscale headscale apikeys create -e 90d) >secrets/headscale
chmod 400 secrets/headscale
chown 65432:65432 secrets/headscale
docker compose up -d
```

6. 检查本机 http://127.0.0.1:18783/_islet/devices/health。按上级 https.conf 模板在组网站点 TLS server 块引入 /etc/nginx/isletlink/devices-*.conf，保留管理 API 拒绝规则。备份站点配置，执行以下命令。

```sh
install -Dm644 location.conf /etc/nginx/isletlink/devices-net.conf
nginx -t && systemctl reload nginx
```

公开路径只使用 /_islet/devices/ 前缀。health 应返回 200，login 应跳转至本站身份服务。向 v1 发送带 X-Islet-Client: desktop 和 Content-Type: application/json 的 POST 请求，未认证应返回 401。公网 /api/v1/node 应返回 404。

## 运行和回滚

- 单实例运行。授权使用 PKCE、state、nonce 和签名校验。管理会话最长 30 分钟，受 ID 令牌有效期限制。重启会清空内存会话。组网注册和设备管理共享应用内的身份服务会话，外部浏览器有独立 Cookie。
- 仅按 issuer 和 sub 配对个人设备，排除标签节点。改名会改变私网域名。备注在 data/devices.db 中保存。删除前检查策略中的显式地址引用。在线删除要求请求显式携带 allowOnline=true，桌面端必须先确认断连后果。旧客户端缺少确认标记时仍只可删除离线设备。使用 ONLINE=1 bash tests/devices-lab.sh 测试真实临时在线节点。管理员对地址段、别名及外部应用的授权仍需单独审查。Headscale 与本地数据库之间没有分布式事务，写入超时后先刷新核对。
- 备份时停止容器并保护 data。日志仅记录操作、主体摘要、节点编号与时间。密钥有效期 90 天，建议提前两周轮换。使用上面的创建命令写入 secrets/headscale.new，设置同样的属主和权限后原子替换 secrets/headscale，重启容器，用已授权的个人设备列表验证，最后在 Headscale 中按旧密钥前缀使其过期。健康检查只证明进程可用。
- 回滚时移出 devices-net.conf，测试并重载 Nginx，在本目录执行 docker compose down。撤销专用 API 密钥并仅移除新增的 Authentik 回调，保留原有 /oidc/callback。保留 data 以便恢复备注。无需重启 Headscale。

## 应用内单点登录

在完成严格回调配置后，复制渲染后的 sso.py 至 /opt/isletlink-devices，在 Authentik Compose 目录执行。先运行事务回滚检查，确认结果后再应用。部署示例使用 Authentik 2026.11。运行前核对专属流程名称未被其他应用使用。

```sh
docker compose exec -T server ak shell -c 'import sys;exec(sys.stdin.read())' </opt/isletlink-devices/sso.py
docker compose exec -T server ak shell -c 'import sys;MODE="apply";exec(sys.stdin.read())' </opt/isletlink-devices/sso.py
```

仅屿连提供方改用专属流程。登录流程复制默认绑定并复用密码、MFA 等阶段。后续增加默认阶段或更改绑定时应同步审核专属流程，重新运行检查可发现差异。恢复原提供方配置时将 apply 换成 rollback，保留专属流程供审查。重新配置提供方后复查回调和流程。

仅设备管理的严格回调可跳过重复同意，注册设备仍需确认。可信设备可选记住身份 30 天，未选择时退出整个客户端即结束本地会话。设备服务使用最长 30 分钟的独立会话，过期时通过 renew 发起 prompt=none 重新校验组权限。应用内退出会清除本地身份分区，并尝试撤销当前身份和管理会话。离线或撤销失败时远端会话可能仍有效，可从身份服务的会话管理中撤销。退出不注销组网节点，也不清除外部浏览器。

## 站点信任

更新设备服务的全部顶层 .mjs 文件并重启 devices 容器。已有 /_islet/devices/ 代理和 Authentik 回调可复用。确保 /data 可持久写入。首次启动生成独立的 Ed25519 站点私钥，管理员在服务器的 Compose 目录通过已验证的 SSH 连接读取公钥指纹。

```sh
docker compose logs --no-log-prefix devices | grep 'IsletLink SHA256' | tail -1
```

将 64 位十六进制指纹与组网域名通过可信渠道交给首台设备。应用用随机挑战验证签名，校验网络和身份域名。成功登录后，设备服务核对 OIDC 会话和该账号的在线节点，再将初始化标记写入 /data/site-enrolled。未完成时，确认本机在线，用应用内账号登录并刷新设备列表。指纹是公开信息，不能代替账号认证。已有站点的任一获准用户持有在线个人节点时均可完成首次启用。

新电脑的账号入口通过 HTTPS 获取签名和首次公钥，信任填写的域名及系统 CA。此方式无法防止输入仿冒域名，或在新电脑第一次连接前真实站点被完全控制。可在每台设备上独立核验指纹。客户端将指纹保存至系统配置，后续登录前复核。签名只约束站点发现信息，不替代 TLS、OIDC 或设备密钥。

单独加密备份 data/site-key.pem 和 data/site-enrolled。勿将私钥放到客户端或公开仓库。密钥丢失、域名变化或指纹不匹配时应停止接入并恢复原配置。此版本不提供自动轮换，受控迁移前须另行规划重新建立信任。

## 主设备与配对

部署同期 pairing.mjs 和代理模板，沿用已有 OIDC 回调。身份提供方必须支持 prompt=login、max_age=0，并在签名 ID Token 中提供本次登录的 auth_time。重验成功后仅允许在 60 秒内设置一次主设备。请保持服务器时钟同步。新客户端未登录时只能通过 pair 路由提交占用、绑定待注册请求、查询和撤回操作，主设备可通过 primary 路由凭已登记的设备签名配对。该路由只允许查询主设备状态、发码、轮询、取消、批准和拒绝。服务端验证签名、所属账号、节点身份和在线状态，桌面端检查锁屏状态。账号管理与设置主设备仍需身份会话。升级前备份 data 目录。服务重启会清除内存会话。尚在有效期内的邀请和回执由 pairing.db 持久化，已有网络节点保留。参阅[配对操作与复验](../../docs/pairing.md)。

## 管理密钥自动轮换

先执行 `./deploy.sh devices`，再执行 `./deploy.sh rotation`。后者单独部署主机定时器，要求 Linux、systemd、Python 3.9+ 与 Docker Compose。不会给设备容器添加 Docker socket。更新轮换脚本也用同一命令。定时器每天按服务器时区 03:20 加 0 至 15 分钟随机延迟执行，安装时立即检查一次。

任务与部署共用 .deploy.lock。它只操作 secrets/headscale 对应的唯一密钥。剩余超过 14 天时只验证凭据，临期时创建 90 天密钥，通过回环 API 验证、原子替换、容器内复验后再停用旧凭据。设备服务按请求读取文件，不必每日重启。切换失败时恢复原文件并停用候选密钥。任务中断时保留 .rotation-pending 中的两个 ID，后续检查会核对当前实际使用的密钥再清理。匹配冲突会停止执行，不能自动猜测哪把密钥属于本服务。

主机检查命令如下。失败时先排查 Headscale、Docker 与密钥文件权限，不要在日志里粘贴密钥或删除轮换记录。

```sh
systemctl list-timers isletlink-rotation.timer
systemctl show isletlink-rotation.service -p Result
journalctl -u isletlink-rotation.service -n 20
cat /opt/isletlink-devices/secrets/rotation.json
```

如需暂停，执行 `systemctl disable --now isletlink-rotation.timer`。不要中途停止正在换发的 service。站点签名密钥、身份提供方凭据、用户设备授权均不纳入自动换发。

## 服务器管理权限

原生与 Docker 共用管理权限。未配置备份管理员时使用[从已登记主设备授权](../../docs/servers.md#授予服务器管理权限)。

桌面和 Agent 均访问本站 HTTPS。普通账号不可列出或编辑整站服务器。设备服务从 secrets/fleet-admin 读取单独指定的 OIDC 主体 SHA256 十六进制摘要，文件缺失时禁用管理。服务端已按同一主体完成备份管理员核验且确需兼任时，由运维在设备服务目录执行以下命令。该授权独立生效，撤销时移除 fleet-admin 文件。请勿覆盖已有授权。

```sh
cd /opt/isletlink-devices && test ! -e secrets/fleet-admin && install -m400 -o65432 -g65432 secrets/backup-admin secrets/fleet-admin
```

首次部署和代码更新执行仓库根目录的 ./deploy.sh devices。设备服务支持数据库模式的 Headscale 0.29.8 和本项目默认 JSON 策略。每台服务器有独立的 tag:islet-server-名称，授权采用设备的实际私网地址。请勿并发编辑控制端策略。发现不兼容的手工规则时需人工核对，释放地址前先撤销授权。不要把管理密钥发给客户端。

服务登记与上报凭据摘要随 devices.db 保存。异机恢复后需重新指定管理员并核对节点及授权。Agent 仅主动请求 /_islet/devices/agent，响应不会下发命令或更改转发目标。初次注册除外，健康上报不需要 Headscale 管理密钥。服务器受理入网但 Agent 尚未完成注册时，应先检查 Agent 日志、预授权密钥与控制端标签，不要重复使用旧码。

参考 [Agent 操作说明](../../docker/agent/SERVER.md)。运行 ISLET_FLEET_LAB=1 bash tests/agent-lab.sh 可在隔离 Docker 网络中联调，需先构建 0.8.0 镜像，安装设备服务依赖并缓存测试镜像。

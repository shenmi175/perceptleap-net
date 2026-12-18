# 个人设备服务

本模块单独运行一个容器，共用既有 Authentik OAuth2 应用。桌面不持有管理员 API 密钥。服务在内网使用 Headscale 管理密钥，该密钥本身有全局管理权限，需按管理员凭据保护。只在专用主机目录部署，禁止把 secrets、data 或渲染后的配置提交到 Git。

## 首次部署

1. 完成主项目站点配置和 Headscale 部署。确认 Headscale 0.29.8 已初始化数据库策略，服务名为 headscale，Docker 网络为 perceptleap-net_default。已有 Authentik 应用应使用 RS256 并通过 profile 提供 groups，允许 net-users。OIDC 主体标识须与 Headscale 一致。
2. 仓库根目录执行 python3 configure.py。使用 Node 22.17 或兼容版本在 server/devices 运行 npm ci --omit=dev --ignore-scripts 和 npm test。在隔离的 Docker 环境从仓库根目录运行 bash tests/devices-lab.sh，所需引擎和控制端缓存见测试脚本。实验使用临时账号和模拟的 OIDC 归属，真实调用控制端。
3. 以 root 创建权限 0700 的 /opt/isletlink-devices。复制 .local/server/devices 下的 compose.yaml、callback.py、location.conf 至此。创建 app 子目录，复制 server/devices 下的四个 .mjs 文件和 node_modules 到 app，确保容器用户可读。无需复制测试文件。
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

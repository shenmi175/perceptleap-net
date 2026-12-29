# 用私网 HTTPS 访问 NAS 上的应用

假设 NAS 已有一个 HTTP 应用。完成后，获准的电脑和手机在浏览器打开 `https://nas.mesh.example.com/`，应用仍自行验证用户身份。这里的域名和端口都是示例。替换为你的站点、私网域名及容器端口。

```text
已授权的设备 ── 私网 TCP 443 ── Docker Agent ── TLS 直通 ── 网关 8443 ── HTTP ── 应用 8080
                                     └──── islet-edge ────┘    └── my-app ──┘
```

网关只将一个私网域名转到一个 HTTP 后端。两个 Docker 网络隔开 Agent 和业务容器。网关不挂载 Docker socket、业务数据或宿主机网卡，不映射宿主机端口。TLS 在网关终止，网关和应用所在的后端网络必须可信。若应用已提供可信 HTTPS，直接在 Agent 映射它的 TLS 端口即可。SMB 等协议不走这个网关。

## 开始前

- 使用 Linux amd64，准备 Docker Engine、Compose v2（支持 `up --wait`）、Python 3.10+ 和可管理 Docker 的终端。适用于具备这些条件的 NAS。已在等效隔离容器网络验证，具体固件仍需实机测试。
- 主设备已经入网并获服务器管理权限。准备一份与设备服务匹配的通用 Docker Agent 安装脚本、压缩包和校验清单。从 [Docker Agent 0.8.0](https://github.com/shenmi175/perceptleap-net/releases/tag/agent-v0.8.0) 获取这三个文件。网关模板和对应摘要请从 [v0.37.0](https://github.com/shenmi175/perceptleap-net/releases/tag/v0.37.0) 下载。只在服务器本机输入组网码。
- 选用独立目录，限制管理权限，不要把它放在 SMB 共享、同步或相册索引目录。先备份应用和数据库。下例用全新节点名 `nas` 和新网络 `islet-edge`，避免覆盖已有 Agent。
- 网关镜像在 [compose.yaml](compose.yaml) 中固定为 Caddy 2.11.9 的摘要。首次启动会从镜像仓库下载。离线环境需预先在目标机准备对应的镜像并核对摘要。网关证书由[本地 CA 签发](https://caddyserver.com/docs/caddyfile/directives/tls)，无需公网域名解析、开放 80/443 或配置 DNS 提供商密钥。

## 1. 检查应用和网络

先在应用的 Compose 配置中确认实际网络名、单段 DNS 别名和容器内端口。下面的 `web` 表示容器网络能解析的应用别名。没有可用的专用应用网络时，可在应用的 Compose 中增加独立网络，并将应用加入。已有网络直接复用。Agent 所在的网络需要能连接你的站点。

```bash
docker network ls
# 仅当确定这是尚未存在的新网络时执行
docker network create --driver bridge islet-edge
```

进入网关模板目录。首次解压离线包时先执行 `sha256sum -c SHA256SUMS`。仅在没有配置时复制样例。

```bash
test -e .env || cp example.env .env
```

| 字段 | 示例 | 选择依据 |
| --- | --- | --- |
| `MESH_HOST` | `nas.mesh.example.com` | 完整私网设备名，无尾点。也可用已下发到此节点的私网别名 |
| `APP_ALIAS` | `web` | 仅在后端网络存在的 HTTP 服务别名 |
| `APP_PORT` | `8080` | 应用容器实际监听的端口 |
| `EDGE_NETWORK` | `islet-edge` | 仅供 Agent 和网关共用的专用桥接网络 |
| `APP_NETWORK` | `my-app` | 已有业务应用网络，与上方网络不同 |

```bash
./nasctl plan
./nasctl check
./nasctl up
./nasctl status
```

`plan` 离线显示流向。`check` 检查配置、网络和别名冲突。若应用已在宿主机发布端口，单独核对原来的入口和防火墙。`status` 验证回环 TLS 握手，显示网关证书的序列号、生效时间和到期时间。它不调用应用。启动失败时先检查网络名、域名和网关容器日志。

## 2. 从主设备配对 Agent

在**另一目录**放好 Agent 安装脚本和压缩包。核验来自可信渠道的摘要，以 root 执行下列命令，替换站点。已经按此映射配对的节点跳过安装。

```bash
sha256sum -c SHA256SUMS
bash install-agent.sh https://net.example.org nas islet-edge 443=islet-gateway:8443
```

1. 主设备打开「添加设备」。在 NAS 终端输入一次组网码，核对名称和端口后在主设备允许加入。
2. 在 NAS 上执行 `/opt/isletlink-agent-nas/serverctl status` 和 `/opt/isletlink-agent-nas/serverctl check`。核对实际私网域名和映射。若域名不一致，改网关 `.env` 中的 `MESH_HOST` 后重新执行 `./nasctl up`。
3. 桌面「我的网络」选择此服务器，找到 TCP 443 的端口授权，先只勾选一台测试电脑。不要在路由器或 NAS 上开公网 443。保留应用原有的登录和多因素验证。

已配对的托管 Agent 会校验注册时的映射。需要改映射时，用新名称和独立状态卷先接入并验证新节点，再撤销旧节点。不要手工替换现有卷或复用旧节点凭据。

## 3. 核对信任并打开服务

回到网关目录，只导出根证书的公开部分。输出的 SHA-256 指纹写到终端。通过独立可信渠道比对指纹后再引入信任。

```bash
umask 077
./nasctl ca > private-root.crt
openssl x509 -in private-root.crt -noout -fingerprint -sha256
```

在已获授权的电脑上先做单次验证。将证书复制到本机并使用同一域名。HTTP 状态取决于实际应用，登录重定向也可能是正常响应。

```bash
curl --noproxy '*' --cacert private-root.crt --max-time 15 --silent --show-error --output /dev/null --write-out '%{http_code}\n' https://nas.mesh.example.com/
```

- 根 CA 可以为其他域名签发证书。优先使用应用独立的信任设置。确实需要系统级信任时，请由设备管理员核对来源和指纹，并记录移除方式。不要导出私钥或跳过 TLS 验证。部分 [Android 应用](https://developer.android.com/privacy-and-security/security-ssl)不接受用户安装的证书。
- 桌面「我的网络 → 私网服务 → 管理目录 → 登记服务」选择 NAS，协议 HTTPS、私网端口 443，路径用 `/` 或应用设置的子路径。设备域名无需填写别名。选择「验证证书」再「打开」。若应用要求可信代理或外部地址，按该应用说明设置准确的私网地址与回调。
- 从第二台未授权的测试设备验证无法访问。移除目录条目仅隐藏入口，收回访问权需撤销端口授权。应用里的令牌、账号和已有登录会话由应用管理员处理。

## 日常维护

| 场景 | 操作 |
| --- | --- |
| 叶证书快到期 | [Caddy 自动管理证书](https://caddyserver.com/docs/automatic-https)，模板设定 12 小时有效期，5 分钟检查一次。用 `./nasctl status` 查看实际到期时间。续期无需重新分发根证书 |
| 证书受信任但返回 502 | 核对业务容器、别名、端口和后端网络。Agent 到网关的 TCP 成功不能说明应用正常 |
| 设备改名或换机 | 先核对新地址和私网 DNS，再同步更新 `MESH_HOST`、应用允许的域名与服务目录 |
| 停止或重启 | `./nasctl down` 保留 CA 卷，再用 `./nasctl up` 启动。不要执行 `down -v`。保持 `EDGE_NETWORK` 名称稳定，它决定 Compose 项目和卷名 |
| 备份 | 加密保存网关的 `pki` 卷、Agent 状态卷与应用数据，并分别验证可恢复性。卷含私钥，禁止公开或上传到项目仓库。屿连控制站点备份不包含 NAS 卷 |
| 彻底下线 | 撤销端口授权，移除目录和静态别名，停用网关及节点，再从信任此 CA 的每台设备移除根证书。确认没有其他依赖后按本地保留策略处理卷 |

### 长时间空闲后首次打开较慢

核对域名、证书、端口和实际应用响应。如果仅在间隔几分钟后偶发连接超时，可在 **Docker Agent 目录** 执行 `./serverctl keepalive on` 试用链路保活。该功能默认关闭，适用于 Docker Agent 0.8.0。只对最近发生实际双向传输且仍在网络映射中的设备进行短时链路检测，不会发出 HTTP 请求。最多维护 8 台，10 分钟无新的有效传输后停止。可能增加手机耗电和中继流量。用 `./serverctl keepalive status` 查看计数，`./serverctl keepalive off` 关闭。开关保存在 Agent 状态卷中，无须重新配对。持续超时请另行检查实际网络。业务应用仍需处理网络中断和重连。

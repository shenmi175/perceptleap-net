# 屿连服务器接入 · Linux amd64

适合把现有 Docker 服务通过单独私网地址提供给指定设备。Agent 作为独立用户态节点接入，不会把宿主机整体加入私网。只转发显式配置的 TCP 流，不监听宿主机公网端口。TLS、登录、应用授权由后端负责。目标看到的是 Agent 发起的连接。

[获取 Docker 0.8.0 离线包](https://github.com/shenmi175/perceptleap-net/releases/tag/agent-v0.8.0) · [从源码打包](../../docs/build.md#docker-agent) · [配置服务器管理员](../../docs/servers.md#授予服务器管理权限)

0.8.0 支持中英文终端提示和监控进程独立恢复。可在安装命令前指定 `ISLETLINK_LANG=en` 或 `ISLETLINK_LANG=zh-Hans`。请从同一版本获取安装脚本、压缩包和 SHA256SUMS。引擎的本地接口持续失去响应约 90 秒后，容器退出，由 Compose 重启。控制端短时中断时保留现有引擎和状态卷。

## 主设备配对

1. 需要 Linux amd64、Docker Compose v2、Python 3、curl、tar、sha256sum、flock 和 root 权限。将同一版本的安装脚本和压缩包放在同一目录，核对 SHA256SUMS 后执行 `bash install-agent.sh https://net.example.org app-one islet-apps`，替换为自己的站点、节点名和网络名。可选第四参数如 `443=web:8443`。已安装时直接在安装目录运行 `./serverctl join`。
2. 在已设为主设备的桌面客户端打开「添加设备」，在终端输入一个组网码。组网码五分钟有效，仅可使用一次。不要放进命令、环境变量或日志。
3. 主设备核对服务器名称和服务映射，点一次「允许加入」。服务端验证主设备签名和服务器管理权限，无需登录。拒绝或过期后重新配对。
4. 回到「我的网络」，选择新服务器，在设备详情中逐端口勾选允许访问的设备，保存并验证身份。可用筛选器只看服务器。未授权的设备默认没有新增放行规则。撤销时取消勾选并保存。实际访问仍受网络其他规则和应用本身权限影响。
5. Agent 每轮检测后等待 30 秒再检查。最近 95 秒未上报或节点离线时，详情不复用上一次的正常结果。TCP 检查只表示从 Agent 到后端的连接状态。用户侧访问请另用获准设备连接私网地址及端口。

托管模式将映射绑定到配对请求，凭据和身份保存在专用状态卷。请勿直接调整托管节点的 TCP_SERVICES 或复制卷。当前不支持桌面修改已注册映射、远程安装 Docker、接管旧手工节点或卸载 Agent。请先撤销授权，再按维护章节停机。需要不同映射时用独立目录、名称和状态卷新增节点。

## 输入错误与恢复

输入格式有误可直接重试，按 Ctrl+C 退出。如果已经批准却没有上线，检查 `./serverctl logs` 和状态卷，避免重复注册。已有身份请使用 `./serverctl up`。

## 部署选项

- 离线安装：从可信机器下载同一版本的压缩包与 SHA256SUMS，核对后复制到服务器的独立目录。解压后执行`./serverctl deploy https://net.example.org app-one islet-apps`。可用 SSH 的 scp 或管理面板传递文件。
- Compose 分步操作：解压后执行`./serverctl prepare https://net.example.org app-one islet-apps`，随后可用 docker compose --env-file .env -f compose.server.yaml config 审查。首次启动运行 ./serverctl join，组网码不会写入 .env。日后可用 ./serverctl up、status、check、logs 或 down。不要使用 down -v，否则会删除身份卷。

在线安装先下载 [安装脚本](https://github.com/shenmi175/perceptleap-net/releases/download/agent-v0.8.0/install-agent.sh)，核验可信摘要后也可单独执行以下命令。请选择发布页中的成品安装脚本，源码模板没有填入校验值。以 root 身份运行，替换站点、节点名和网络名。如只需预置，添加 --prepare 作为第一个参数。

```bash
bash install-agent.sh https://net.yourdomain.org cloud-one private-apps 443=web:8443
```

## 手工模式

以下是手工授权的独立流程。请选择一种接入方式，手工模式没有桌面上报凭据。

### 准备

使用 Docker Engine、Compose v2、Bash 和 Python 3。在受保护的独立目录解压离线包并确认外层摘要来自可信渠道。以下示例将两个入口转发给同一专用 Docker 网络中的 web、api 容器。请填入实际域名和服务名。

```bash
./serverctl load
docker network create private-apps
# 已有网络可直接使用。也可以在业务 Compose 中声明 external 网络。
docker network connect --alias web private-apps my-web
docker network connect --alias api private-apps my-api
./serverctl init https://net.yourdomain.org cloud-one private-apps 443=web:8443,8080=api:8000
./serverctl validate
```

只接入节点时省略最后一个参数。目标使用单段 Docker DNS 别名，端口范围 1–65535。不要添加 Docker socket、NET_ADMIN 或 host 网络。此模式不接管宿主机的 SSH、路由、DNS，不提供任意网段转发、UDP 或出口节点。请在专用网络里使用可信后端，避免将不相关容器加入同一网络。

## 访问控制

每台服务器使用独立名称和对应的 tag:islet-server-名称。名称以小写字母开头，只含小写字母、数字和内部短横线，最长 47 字符。管理机在仓库根目录导出当前策略并为具体的客户端地址生成候选文件。示例地址需要替换，双栈设备应指定两个地址。

```bash
umask 077
.local/hs policy get > .local/before.json
python3 access/server.py cloud-one --client 100.64.0.45 --client fd7a:115c:a1e0::2d \
  --port 443 --port 8080 < .local/before.json > .local/cloud-one.json
```

生成器只接受严格 JSON，保留其他规则。已有宽泛授权也会生效，应用前必须检查。将候选文件及 access/manage.py 放在控制服务器受保护的目录。按 access/README.md 的 plan、apply 和 rollback 流程核对并应用。请在客户端删除或地址回收前撤销基于地址的规则。不要把节点密钥放在 .env、命令参数或镜像中。

在已完成免密 SSH 主机校验的管理机执行，按实际路径替换主机及目录。预授权密钥从管道进入目标，首次入网后自动移除临时密钥文件。

```bash
set -o pipefail
.local/hs preauthkeys create --tags tag:islet-server-cloud-one -e 5m | ssh my-server 'cd /opt/isletlink-server && ./serverctl enroll'
```

## 维护

- `./serverctl status` 显示节点编号、私网地址、域名、标签、端口和可用的授权到期信息。
- `./serverctl check` 额外向每个已配置后端建立一次 TCP 连接。DNS 失败、拒绝、超时等以非零状态返回。业务进程可能记录短连接。请另从获准客户端测试实际业务响应。
- `./serverctl logs` 查看近期引擎状态。控制端不可达或授权失效时请先排查，不会自行申请新密钥。
- 调整映射时先收紧旧访问规则，修改 .env 的 TCP_SERVICES，执行 `./serverctl validate && ./serverctl up`，确认后再授权新增端口。重建时保留原名称、控制地址和状态卷。升级时先备份 .env 和卷，在原目录更新公开文件并执行 load、up。勿把旧卷复制给另一个节点。
- `./serverctl down` 只移除容器。完全撤销时先从控制端核对并删除对应节点，撤销专用策略，确认无须保留身份后再删除该项目的专属卷。不要删除现有业务网络或其他应用数据。

### 空闲后经常需要重新建连

先检查私网 DNS、目标端口授权和证书。若持续访问正常，但间隔几分钟后的首次连接偶尔超时，提供 TCP 映射的 Docker 服务器可以试用**链路保活**。默认关闭。使用装有 0.8.0 镜像的服务器，在该 Agent 目录中执行。无须重新配对或重启。

```bash
./serverctl keepalive status
./serverctl keepalive on
# 正常使用应用后，再查看计数
./serverctl keepalive status
# 不再需要时关闭
./serverctl keepalive off
```

- 状态卷只保存开关。仅统计当前容器运行期间的活动，重启后等新的数据传输。约 5 秒采样一次，只有同一私网节点在一次采样间隔内双向字节都增加且增量合计至少 16 KiB 才会加入。最多维护最近 8 台。
- 空闲约 45 秒后，使用 [Tailscale CLI](https://tailscale.com/docs/reference/tailscale-cli) 的 `ping --tsmp` 检查私网链路，不连接应用端口。每次采样最多启动一次检查。持续有上述流量时推迟检测，10 分钟无新活动后停止。探测本身不能延长保活。检测可能增加中继流量或唤醒手机。
- 发现引擎、控制同步、身份、地址或在线状态异常时放弃原目标。单次探测失败也会暂停，等待新的实际传输。停止后已发出的检测仍可能在几秒内完成。撤销某个端口且还有其他互联授权时，网络节点可能仍在彼此的映射中。
- `enabled` 是开关，`active` 是暂时维护的节点数，`sent` 和 `answered` 为本次运行的发送和应答计数。统计不含对端名称、地址或业务内容。保活不能代替应用登录、请求重试、端口授权或业务健康检查。

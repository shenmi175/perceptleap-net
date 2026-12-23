# 屿连服务器接入 · Linux amd64

适合把现有 Docker 服务通过单独私网地址提供给指定设备。Agent 作为独立用户态节点接入，不会把宿主机整体加入私网。只转发显式配置的 TCP 流，不监听宿主机公网端口。TLS、登录、应用授权由后端负责。目标看到的是 Agent 发起的连接。

## 桌面接入（推荐）

1. 管理员在屿连 0.27.2 的「我的网络 → 添加设备 → 接入 Docker 服务器」填写名称、Docker 网络和服务。每行对应一个私网 TCP 端口、一个 Docker 容器别名和一个后端端口。最多 16 项。仅接入时移除空白映射行。确认后验证管理员账号。
2. 服务器需要 Linux amd64、Docker、Compose v2、Bash、Python 3、flock、tar 和 curl。使用 root 在云主机控制台或 SSH 终端操作。不需要将私钥交给客户端。网络不存在时创建同名 Docker bridge，已有业务容器须由管理员接入该网络。
3. 在桌面选择部署方式，执行复制的命令。在 IsletLink code 提示处粘贴一次性接入码并回车。有效期 10 分钟，请勿把接入码写入命令、环境文件或聊天记录。如果仅因接入码过期中断，重新发码，确保目录中的 .env 与新申请完全一致且没有容器和旧身份后运行 ./serverctl join。
4. 回到「我的网络」，选择新服务器，在设备详情中逐端口勾选允许访问的设备，保存并验证身份。可用筛选器只看服务器。未授权的设备默认没有新增放行规则。撤销时取消勾选并保存。实际访问仍受网络其他规则和应用本身权限影响。
5. Agent 每轮检测后等待 30 秒再检查。最近 95 秒未上报或节点离线时，详情不复用上一次的正常结果。TCP 检查只表示从 Agent 到后端的连接状态。用户侧访问请另用获准设备连接私网地址及端口。

托管模式将映射绑定到接入码，凭据和身份保存在专用状态卷。请勿直接调整托管节点的 TCP_SERVICES 或复制卷。当前不支持桌面修改已注册映射、远程安装 Docker、接管旧手工节点或卸载 Agent。请先撤销授权，再按维护章节停机。需要不同映射时用独立目录、名称和状态卷新增节点。

## 输入错误与恢复

在安装目录执行 `./serverctl join` 即可继续。终端隐藏输入，粘贴桌面「复制接入码」中的完整内容，形如 `isl1-` 加 64 个小写十六进制字符。空行、截断、误粘贴安装命令均可原地重试。按 Ctrl+C 可退出。安装命令可以重新执行，配置不一致、未知文件版本或已有身份时请先核对原目录。请勿删除状态卷。

服务端拒绝接入码时，一次性检查容器退出，不启动常驻服务。请在原桌面会话的待接入设备详情重新复制，过期则按原名称与服务映射重新申请。网络中断或已兑换但未上线时，先检查控制端记录与日志，避免重复签发。

## 部署选项

- 在线安装：桌面命令固定 GitHub Releases 的 agent-v0.4.2 和安装脚本摘要，脚本校验安装包后写入 /opt/isletlink-agent-节点名。GitHub 会收到下载请求和来源 IP。同版本文件和配置校验一致时继续安装。0.4.1 仅允许迁移经校验且没有容器、卷和凭据目录的未注册实例，原目录保留为备份。仅在服务器下载，私网站点和接入码不发送给 GitHub。
- 离线安装：从可信机器下载同一版本的压缩包与 SHA256SUMS，核对后复制到服务器的独立目录。解压后执行桌面生成的 ./serverctl deploy 命令。可用 SSH 的 scp 或管理面板传递文件。
- Compose 分步操作：解压后执行桌面生成的 ./serverctl prepare 命令，随后可用 docker compose --env-file .env -f compose.server.yaml config 审查。首次启动运行 ./serverctl join，接入码不会写入 .env。日后可用 ./serverctl up、status、check、logs 或 down。不要使用 down -v，否则会删除身份卷。

在线安装先下载 [安装脚本](https://github.com/shenmi175/perceptleap-net/releases/download/agent-v0.4.2/install-agent.sh)，核验可信摘要后也可单独执行以下命令。替换站点、节点名和网络名。如只需预置，添加 --prepare 作为第一个参数。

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
python3 access/server.py cloud-one --client 100.64.0.12 --client fd7a:115c:a1e0::c \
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

# 让私网设备访问服务器上的应用

[首页](../README.md) / 接入服务器 · [部署控制站点](../server/README.md) · [给编码智能体的部署提示词](ai-deploy.md#c)

如果你要在外面打开家里的 Web 应用，Agent 应安装在提供该应用的主机上。控制服务器只负责组网时，不必再装 Agent。安装前保留云控制台、局域网或其他独立管理通道。

| 需求 | 推荐选择 | 访问路径 |
| --- | --- | --- |
| 访问 SSH、宿主机进程、UDP，或由服务器访问电脑 | [Linux 原生 Agent](../native/README.md) | 私网 IP → islet0 → 宿主机监听端口 |
| 只提供指定容器服务，隔离宿主机 | [Docker Agent](../docker/agent/SERVER.md) | Agent 私网 IP → 显式 TCP 映射 → 应用容器 |

两种模式都需要主设备批准。初次安装需要服务器本地管理权限，可用云控制台或 SSH。日常在桌面授权端口无需配置 SSH。不要在两个引擎上同时启动同一份身份。

升级到 [v0.37.0](https://github.com/shenmi175/perceptleap-net/releases/tag/v0.37.0) 后，可在[访问策略](infrastructure-035.md)中管理个人设备和服务器之间的访问。接入已有 HTTP 应用也可使用 [NAS 私网 HTTPS 网关](../docker/nas/README.md)。原生 Agent 0.37.0 和 Docker Agent 0.8.0 的提示语言见[语言设置](localization.md)。

## 授予服务器管理权限

**在控制服务器操作。** 个人账号成为主设备后不会自动获得全站服务器管理权限。设备服务读取 `/opt/isletlink-devices/secrets/fleet-admin`，文件中保存唯一获准的 OIDC 主体摘要。先确认该账号确实应当管理整站服务器。以下方式二选一。

- 已核实的备份管理员需要兼任时，按[设备服务指南](../server/devices/README.md#服务器管理权限)复制对应摘要。
- 没有部署备份时，使用下面的独立步骤。无需为此开启备份。适用于仓库默认 Docker 数据卷和 SQLite 配置。先在目标主设备查看本机节点编号，在控制台独立核对节点归属。不要使用服务器自身的编号。

以 root 在控制服务器执行。将示例 `123` 换成确认过的主设备节点编号。脚本核对已登记主设备的节点、机器密钥和账号，仅读取数据库，使用独占创建避免覆盖旧管理员。

```bash
cd /opt/isletlink-devices &&
python3 - 123 <<'PY'
import hashlib, os, sqlite3, sys
from pathlib import Path

node = sys.argv[1]
if not node.isdecimal() or int(node) < 1:
    raise SystemExit("请填写主设备节点编号")
db = sqlite3.connect("file:data/pairing.db?mode=ro", uri=True)
hs = Path("/var/lib/docker/volumes/perceptleap-net_state/_data/db.sqlite")
db.execute("ATTACH DATABASE ? AS hs", (hs.as_uri() + "?mode=ro",))
rows = db.execute("""
    SELECT m.subject FROM masters m
    JOIN hs.nodes n ON n.id=m.id AND n.machine_key=m.machine
    JOIN hs.users u ON u.id=n.user_id AND u.provider_identifier=m.subject
    WHERE m.id=? AND n.deleted_at IS NULL AND u.deleted_at IS NULL
""", (node,)).fetchall()
if len(rows) != 1 or not rows[0][0]:
    raise SystemExit("主设备与账号匹配失败，未授权")
digest = hashlib.sha256(rows[0][0].encode()).hexdigest()
os.umask(0o077)
with open("secrets/fleet-admin", "x") as out:
    out.write(digest)
    out.flush()
    os.fchown(out.fileno(), 65432, 65432)
    os.fchmod(out.fileno(), 0o400)
print("已为核验过的主设备所属账号启用服务器管理")
PY
```

若提示文件已存在，先由运维核实现有管理员，勿直接覆盖。若提示数据库不存在，检查 Docker 卷路径和部署方式。完成后用该账号在桌面刷新 **我的网络**，确认能看到 **访问策略**。更换主设备不会转移管理员账号。撤销管理权限时移走授权文件，并单独核对存量网络规则。

## 示例一：通过私网使用 SSH

1. 在构建机[生成原生包](build.md#linux-原生-agent)，传到目标服务器，按[原生安装步骤](../native/README.md#安装)校验、解压和安装。
2. 在目标服务器运行 `sudo isletctl join app-one`。主设备打开 **添加设备**，将完整组网码粘贴到服务器的交互提示中，再回到主设备核对并批准。
3. 目标服务器执行 `sudo isletctl status`，确认 `ready` 为真。用 `sudo ss -lnt` 核对 SSH 的实际监听地址和端口。只监听回环地址时，私网设备无法直接连接。
4. 在桌面打开服务器详情，选择 **授权端口**，协议 TCP，端口填实际值，例如 22。选择 **指定设备**，只勾选需要访问的电脑，保存并验证身份。
5. 从获准电脑在 **网络诊断** 中检查 TCP 22，再用原 SSH 用户和密钥连接，例如 `ssh admin@100.64.0.23`。核对主机指纹，用实际用户名和地址替换示例。新增私网授权无需新增公网入站规则。

## 示例二：共享 Docker 网页服务

假设应用容器在自定义网络 `private-apps` 中可通过 `web:8080` 访问，目标是只分享这一项服务。将[构建好的 Docker 离线包](build.md#docker-agent)的三个文件复制到同一空目录。以 root 在目标服务器上运行，替换组网域名和应用参数。

```bash
sha256sum -c SHA256SUMS
docker network inspect private-apps
bash install-agent.sh https://net.example.org app-web private-apps 8080=web:8080
```

先核对摘要和目标容器确实在该网络上，再执行安装。左侧 8080 是私网入口，右侧是容器别名和容器内部端口。映射不改变应用实际使用的 HTTP 或 HTTPS 协议。按终端提示输入组网码，在主设备核对映射并批准，最后在桌面给指定设备授予该 TCP 端口。

用获准电脑打开 `http://目标私网IP:8080/`。如果健康上报正常但页面打不开，分别检查 Agent 到容器的连接、客户端访问权限和应用自己的认证。已有部署的重试和维护见 [Docker 指南](../docker/agent/SERVER.md)。

## 授权后复核

- 从获准设备完成一次真实业务请求。在可控测试环境中，用无授权的测试设备验证同一目标未被其他规则放行。
- 同账号继承会覆盖未来加入的个人设备。设备分组跨账号时尤其要检查成员。反向访问和 UDP 需要各自的授权，详见[访问策略](access-033.md)。
- 先撤销授权再移除节点，停机前确保其他管理通道可用。删除设备记录不会远程卸载 Agent。
- [测速与 MTU](net-01-07.md)使用独立端口和服务端白名单。普通业务接入无需开启它。

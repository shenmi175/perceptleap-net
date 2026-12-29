# 屿连 Linux 原生 Agent

[访问策略矩阵、动态分组、UDP 和原生 Agent 自动更新](../docs/access-033.md)

适用于 Linux amd64 宿主机，需 systemd、Python 3.10+、系统 CA、iproute2、iptables 或 nftables、可用的 /dev/net/tun 和 root 权限。宿主机通过 islet0 参加私网，可运行 SSH、数据库等现有服务。只希望分享容器中的特定 TCP 服务时使用 [Docker 模式](../docker/agent/SERVER.md)。同一身份只能启动一个引擎。

## 安装

[获取 Linux 原生包与校验文件](https://github.com/shenmi175/perceptleap-net/releases/tag/v0.37.0) · [配置服务器管理员](../docs/servers.md#授予服务器管理权限) · [启用测速和 MTU 响应](../docs/net-01-07.md#启用原生响应端)

在构建机运行 `./native/build.sh`，将 dist 下的 tar.gz 和 .sha256 通过可信通道传到服务器。校验和用于检查传输，请独立核对可信构建机的摘要。桌面及设备服务需要支持原生 Agent。主设备账号需具备服务器管理权限。

```sh
sha256sum -c isletlink-native-linux-amd64.tar.gz.sha256
tar -xzf isletlink-native-linux-amd64.tar.gz
cd isletlink-native-linux-amd64
sudo ./install.sh
sudo isletctl join app-one
```

在主设备打开「添加设备」。在服务器终端粘贴完整组网码一次，核对站点域名、设备名和原生网卡类型，在主设备批准。仅使用自己生成的码，码内域名决定接入站点。首次配对由 HTTPS 校验站点证书。不要把组网码写进命令行或日志。省略名称将使用短主机名，需小写字母开头、字母数字或连字符，最长 47 位。

自 0.35.0 起，可在[访问策略](../docs/infrastructure-035.md)里添加从本服务器到其他受管服务器的单向授权。后台会容忍短暂的引擎接口超时，持续约 90 秒无响应时由系统服务重启恢复，沿用原身份。若仅为控制端暂不可用，先确认现有私网业务是否仍在传输。

## 授权与诊断

- 新服务器默认不添加访问规则。检查自建站点已有策略。进入「我的网络 → 服务器详情 → 授权端口」，选择 TCP，输入 22，勾选个人设备并验证管理员身份。默认仅选中的设备可访问。勾选「同账号全部个人设备」时，当前管理员账号所有个人设备（含未来加入的设备）都能访问这个端口。取消账号继承并清空勾选后保存，会撤销该端口的专属授权。
- 在设备详情用「检查 TCP」验证实际端口，再使用原有 SSH 用户和密钥登录。授权不会安装或启动业务服务。只绑定回环地址的服务无法从私网访问。检查监听地址与防火墙，避免为私网测试额外开放公网。
- 在「服务器访问个人设备 → 授权反向访问」单独指定目标设备、TCP 或 UDP 协议和端口。只有原生模式支持此方向，设备防火墙也需允许入站。含手工规则的策略可能锁定编辑，请保留备份并在控制端核对。
- 每 30 秒向站点上报健康，超过 95 秒标记过期。授权、在线、端口可达分别表示访问规则、控制器连接及实际 TCP 握手。Agent 不接管系统 DNS，不接受子网路由，不配置出口节点。默认使用引擎的 Linux 防火墙集成，部署前核对本机防火墙。
- 升级时解压新包再次运行安装脚本。身份存储在 /var/lib/isletlink-native，必须限 root 读取。不要将状态目录随安装包分发。

```sh
sudo isletctl status
ip -brief address show islet0
sudo systemctl status isletlink-native
sudo journalctl -u isletlink-native -n 40
sudo systemctl restart isletlink-native
```

## 名称与移除

使用 0.32.0 及以上桌面和对应设备服务。管理员在设备详情操作时需要验证身份。改名会更新 Headscale 名称和私网域名，保留 Agent 注册名、系统主机名、服务器标签和已有授权。备注仅存于设备服务。

按账号授权依赖 [Headscale 的 OIDC 身份标识](https://headscale.net/stable/ref/oidc/)。同一账号中通过配对入网的个人节点也会继承此权限。SSH 仍需独立的主机账号与密钥。旧客户端无法完整显示账号授权，管理端请同步升级。

从桌面移除个人设备时，设备服务会先清理能够识别的双向专属设备规则。按账号的授权会继续有效。手工维护的混合规则可能需要控制端处理。避免绕开设备服务直接删除节点，以免释放仍在专属规则中的地址。

移除服务器会先撤销双向专属规则，再删除节点和管理记录。跨服务操作中断后先核实节点和剩余标签，避免重复分配。此操作不会卸载远端软件。若要重新加入，先确认旧节点已经移除，在服务器保留独立管理通道，停止服务并隔离旧凭据，再生成新组网码。

```sh
sudo systemctl disable --now isletlink-native
sudo mv /var/lib/isletlink-native "/var/lib/isletlink-native.retired-$(date +%s)"
sudo isletctl join app-one
```

旧凭据应保持 root 私有，确认新身份正常后按本地密钥保管要求处理。重新接入后需要重新授权服务器端口。

## 从 Docker 迁移

仅支持标准路径、已配对、无服务映射的托管服务器。请使用独立管理通道，先记录旧编号和地址。在安装脚本完成后，跳过 join，在解压目录执行 `sudo ./migrate.sh app-one`。脚本停止原容器，保留原卷并禁用 Compose 文件，冷复制完整身份，再启动原生服务。启动检查失败时尝试恢复旧容器。核对编号、地址、网络策略和业务连接后再新增授权。

回退前撤销新增的宿主机端口规则，确认旧卷仍然有效。下列示例假设服务器名为 app-one。旧卷是迁移时的快照，长期运行或身份轮换后需重新核实有效性。

```sh
sudo systemctl disable --now isletlink-native
cd /opt/isletlink-agent-app-one
sudo mv compose.server.yaml.disabled compose.server.yaml
sudo docker compose -f compose.server.yaml up -d agent
sudo ./serverctl status
```

停用原生服务后仍保留身份。确认旧服务正常前不要清空任何卷。重新启用前确认另一引擎已停止。

## 隔离验证

准备 tests/agent-lab.sh 所需的固定版本 Headscale、引擎、Docker 镜像后，在仓库根目录执行以下命令。实验网络使用独立 TLS 端口和独立网络命名空间。

```sh
ISLET_FLEET_LAB=1 ISLET_NATIVE_LAB=1 bash tests/agent-lab.sh
ISLET_FLEET_LAB=1 bash tests/agent-lab.sh
```

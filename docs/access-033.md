# 屿连 0.33.0 · 访问策略与原生 Agent 更新

## 访问策略

先升级设备服务，再使用新版桌面端。服务器管理员在「我的网络 → 访问策略」中查看本服务管理的授权。未取得管理员会话或旧版服务不返回分组能力时，客户端隐藏矩阵入口。

每一列对应一台个人设备。每行对应服务器、方向、协议和端口。点击行标题可编辑，选择一台原生服务器可新增授权。矩阵仅表示授权配置，其他手工 ACL、主机防火墙和服务监听状态需要另外核实。

| 标记 | 含义 |
| --- | --- |
| ✓ | 指定设备或动态分组授权 |
| 全 | 继承当前管理账号的个人设备授权 |
| — | 没有这一项授权 |

「新建分组」可选择多台个人设备。组名在站点内唯一，最多 32 个字符，每组最多 100 台设备。服务器是授权目标或发起方，不加入个人设备组。组允许跨账号选择，管理员应核实每个成员。创建分组本身不会开放任何端口。

- 进入「授权端口」或「授权反向访问」，选择 TCP 或 UDP、端口及一个分组。每个方向和协议的同一端口只使用一种授权范围。切换范围会替换该行。选择「指定设备」且不勾选任何成员，保存可撤销该行。
- 编辑分组可查看关联端口，确认后会同步调整规则。删除组会撤销关联授权。移除最后一台个人设备会同时清理空组。权限变更由管理员重新验证。
- TCP 和 UDP 的同一端口独立授权。原生 Agent 可配置双向规则。Docker 保留已有 TCP 映射。UDP 可达性由实际业务请求确认，现有 TCP 检测不用于 UDP。
- 若外部修改了授权，服务会拒绝覆盖不一致的成员清单。刷新后先在矩阵确认实际规则，再重新指定分组或解除绑定。控制器与设备服务数据库无法跨服务原子写入，网络中断后需检查两边状态。
- 旧桌面缺少协议区分，同端口存在 UDP 或分组授权时写入会被拒绝。请升级所有管理端。

## 自建签名更新源

原生 Linux amd64 Agent 默认关闭自动更新。定时器使用服务器本地时间每天 04:00 开始，随机延迟最多 40 分钟。错过计划的服务器恢复后可补执行。更新会重启原生服务，可能短暂断开连接。桌面在服务器详情显示版本与定时器启用状态。Docker 容器由宿主机管理员更新。

构建机使用 OpenSSL 3。首次创建站点专用签名密钥，离线备份并限制文件权限。切勿将私钥上传到控制器、Agent 或仓库。

```bash
umask 077
mkdir -p ~/.config/isletlink
key="$HOME/.config/isletlink/native-signing.key"
test -e "$key" || openssl genpkey -algorithm ED25519 -out "$key"
./native/build.sh
./native/sign.sh "$key"
```

将 dist/native-release、dist/native-update-public.pem 和 native/publish.sh 通过受信任通道传至控制服务器。在控制服务器的接收目录执行以下命令。发布仅替换最新一份通用包，下载需要原生节点的注册令牌。

```bash
sudo bash publish.sh native-release native-update-public.pem
```

将 dist/isletlink-native-linux-amd64.tar.gz、同名 .sha256 和公钥传至目标服务器。先独立核对公钥与包摘要。已入网主机保留原身份，无需再次配对。新主机安装后按原生 Agent 说明运行 isletctl join。

```bash
sha256sum -c isletlink-native-linux-amd64.tar.gz.sha256
tar xzf isletlink-native-linux-amd64.tar.gz
sudo ./isletlink-native-linux-amd64/install.sh --enable-updates "$PWD/native-update-public.pem"
sudo systemctl start isletlink-update.service
sudo systemctl list-timers isletlink-update.timer
sudo journalctl -u isletlink-update.service -n 20
```

后续调整 native/VERSION 后重新构建、签名和发布。服务只接受固定公钥签名、更高版本、匹配平台和摘要的包。更新范围包括引擎、Agent、更新程序和许可证。systemd 单元及信任公钥变更需管理员手动安装。更新前保留一份旧文件，重启后核对节点编号和地址，失败则回退。中途断电可重新运行更新服务完成回退。身份目录 /var/lib/isletlink-native 单独保存。

停用自动更新使用 `sudo systemctl disable --now isletlink-update.timer`。如需更换签名密钥，先通过受信任通道部署新公钥，再切换签名源。

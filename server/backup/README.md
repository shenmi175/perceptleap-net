# INF-01 · 自动备份和离线恢复

## 安装

适用于仓库默认部署路径、已注册的 Linux 主设备和使用 systemd 的服务器。服务器需有 Python 3.12、python3-cryptography、Docker 和已登记主设备。先检查 local.json 中 SSH 别名及已信任的主机密钥。在主设备的仓库根目录运行以下命令。

```sh
./deploy.sh devices
bash server/backup/deploy.sh
./deploy.sh check
```

脚本用本机站点指纹、节点编号和服务器上已登记的主设备、Headscale 节点、OIDC 账号关联核验身份。首次部署把对应账号标识的 SHA-256 固定在设备服务 secrets/backup-admin。更换主设备不会转移权限。更换备份管理员需要站点运维人员独立复核新账号、替换该文件并检查旧权限已失效。更新控制端或设备镜像后重跑安装脚本以刷新 images.json 中的镜像 ID。

服务开机运行，备份计划默认关闭。仅设备服务可通过受限的本地套接字访问，桌面通过现有设备管理 API 操作。信任边界包括服务器 root、设备服务和身份提供方。具备服务器读取权限的人本来就可以读取在线源数据。备份加密保护归档泄露场景，无法抵御在线主机被完全接管。

## 使用和换机

1. 在设置 → 服务器 → 查看备份中选择周期、UTC+8 时间和保留数量。首次开启或立即备份需要输入两遍独立的高强度恢复口令，至少 16 字符，推荐密码管理器生成并异地保存。账号验证、备份口令分开保管。保存计划、手动创建和导出均需重新验证管理员。
2. 主进程生成 RSA-3072 密钥，用 scrypt 和 AES-256-GCM 在本机封装并试解密私钥。上传公钥和加密私钥。每个 ILB1 文件含加密私钥、用 RSA-OAEP-SHA256 封装的一次性数据密钥、AES-256-GCM 加密的 ZIP 和站点 Ed25519 签名。具有密文的人可离线尝试猜测口令。遗忘口令无法通过登录重置。首版没有密钥轮换界面。
3. 每次成功后检查恢复点列表，使用「预检」核对服务器文件摘要。导出到新文件，另存可信站点指纹，定期复制到异机。换电脑后登录同一管理员账号可以重新下载，无需原电脑。服务器丢失时只能使用异机副本。保留上限只适用于服务器归档。
4. 服务器每 15 秒检查计划。任务冲突或计划失败后 5 分钟重试。手动和首次创建失败时保留原计划，在设置中检查错误并重试。计划关闭保留已有版本。保存更低的保留数会淘汰旧版本。最近一次失败可在刷新后查看，服务器上用 journalctl -u isletlink-backup 排查。

## 离线预检和恢复

在受信任的 Linux 隔离环境安装 python3-cryptography，保留至少 1 GiB 加工作区和另存当前状态的空间。提前保存仓库和指纹，输入完整 64 位十六进制指纹。命令会交互读取恢复口令。第一条执行解密及完整性预检，第二条解包到全新路径。

```sh
/usr/bin/python3 server/backup/archive.py backup.ilb "$PIN"
/usr/bin/python3 server/backup/archive.py backup.ilb "$PIN" "$HOME/isletlink-restore-new"
```

检查签名、站点密钥、固定清单、SQLite 完整性、主设备和账号关联。先在隔离环境匹配 images.json 和 Compose 版本，检查站点域名、OIDC、ACL 以及恢复点之后的新增和撤销记录。禁止把恢复目录放在网站目录或上传仓库。

| 恢复目录 | 对应位置 |
|---|---|
| state | Headscale 专用 state 卷，整组恢复，避免混入旧 WAL 和 SHM |
| control | /opt/perceptleap-net 下的同名文件 |
| devices | /opt/isletlink-devices 下的同名文件，data 和服务凭据需恢复容器 UID 65432 权限 |
| nginx | 仅恢复屿连站点配置和设备路由，先核对 TLS 证书与现有域名 |

恢复时由运维人员冻结入口和部署、停备份服务与轮换定时器、持有 .deploy.lock、停止组网写入并另存现状。独立 Authentik、TLS 证书与应用代码需另行准备。按仓库部署对应代码，复制 control/secrets/oidc 到 devices/secrets/oidc。重验管理 API 凭据和轮换状态、备份管理员、主设备及 ACL，撤销不应重新生效的授权，再检查签名、登录、组网和 Nginx。失败时保持入口关闭并整组回滚。完成后释放锁并恢复服务与轮换任务。新服务器需重新设置备份计划。桌面不提供在线覆盖按钮。

## 测试

从仓库根目录执行 `/usr/bin/python3 server/backup/test_backup.py`，需要 Node 22 和 Python cryptography。测试使用临时数据库、模拟密钥和真实桌面加密代码。权限用 `node --test server/devices/test/backup.test.mjs` 验证。桌面集成测试使用与 tests/settings.cjs 相同的 Electron 环境执行 tests/backup.cjs。

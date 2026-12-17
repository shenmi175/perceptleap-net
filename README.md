# PerceptLeap Net

为自建 Headscale 网络提供中文桌面客户端、服务端部署模板和独立管理控制台。支持 Ubuntu 24.04 amd64 和 Windows x64。每个部署者用自己的域名生成客户端，仓库不提供公共组网服务或预配置安装包。

- 桌面端支持设备登录、同账号设备列表、地址复制、托盘和手动检查更新。
- 控制端使用 [Headscale](https://github.com/juanfont/headscale) 和内置 DERP，部署模板关闭公共 DERP 列表。身份服务独立运行，默认对接 [Authentik](https://github.com/goauthentik/authentik)。
- 管理端使用 [Headscale UI](https://github.com/munmunmiao/headscale-ui)，仅通过管理机 SSH 隧道访问。桌面客户端不需要服务器 SSH 权限。
- 桌面使用 [Electron](https://github.com/electron/electron) 和 [Tailscale](https://github.com/tailscale/tailscale) 网络引擎。本项目独立维护，与上游产品无官方关联。

## 1. 生成你的配置

请在 Linux 构建机上使用 Git 和 Python 3.10 以上版本。脚本从 Git 索引读取模板，需要完整克隆。

```bash
git clone https://github.com/shenmi175/perceptleap-net.git
cd perceptleap-net
cp config.example.json local.json
```

编辑 `local.json`。示例域名和文档地址不能直接部署。

| 配置项 | 填写内容 |
| --- | --- |
| network | 控制服务的 DNS 名称，A 记录直连服务器，不启用 CDN 代理 |
| identity | 独立 Authentik 站点的 DNS 名称 |
| magic_dns | 独立的内网 DNS 后缀，不能覆盖控制域名 |
| ipv4 | 绑定在服务器网卡上的公网 IPv4 |
| ssh_host | 已配置并核验主机密钥的 SSH 别名，需要服务器管理权限 |

```bash
python3 configure.py
cd .local
node --test tests/*.test.js
```

从此处起在 `.local/` 下执行命令。更改本地配置或拉取新源码后，在仓库根目录重新生成。生成过程会覆盖工作副本中的模板文件。请勿提交 `local.json`、`.local/`、私钥、服务端密钥或安装包。不要将密钥填进示例文件。

## 2. 准备身份服务和服务器

准备独立的 Authentik 实例。在其中建立机密 OIDC 客户端和应用，客户端 ID 与应用 slug 均为 `perceptleap-net`。使用授权码、PKCE S256、签名密钥、openid 和 profile 范围。只有获准的用户加入 `net-users` 组，确保令牌包含 groups 声明。将下列示例替换为自己的站点。

- Issuer 为 `https://auth.example.com/application/o/perceptleap-net/`。
- 精确回调地址为 `https://net.example.com/oidc/callback`。
- 在服务器创建 `/opt/perceptleap-net/secrets/oidc`，仅存放客户端密钥。限制文件访问权限，确保 Headscale 容器用户能读取。不要把密钥放入仓库、客户端或命令行参数。

部署脚本面向有 Docker Compose、Nginx、Certbot、curl 和 UFW 的 Linux 主机。允许 TCP 80、443 和 UDP 3478。先查看 `server/install.sh` 和已有站点，脚本会写入独立 Nginx 配置、申请证书、重建项目容器并 reload Nginx。已有部署请先备份数据并安排维护窗口。

```bash
./deploy.sh
```

仅首次部署空库时，在服务器执行 `bash /opt/perceptleap-net/bootstrap.sh`。它会创建 owner、设置同账号互访策略并添加 STUN 防火墙规则。已有网络不要运行此脚本，以免覆盖现有策略。

管理电脑执行 `./admin.sh`，保持隧道打开，再访问 [本机控制台](http://127.0.0.1:18782/)。在另一个终端进入同一个工作目录执行 `./hs apikeys create -e 8h`。将短期密钥仅输入本机控制台，服务器地址填 `http://127.0.0.1:18782`。管理密钥具有高权限，不要分发给客户端。

## 3. 构建和安装

构建环境需要 Node.js 22、bash、curl、zip、unzip、dpkg-deb、GNU 核心工具和支持 MSI 解包的 7z。构建会从上游下载固定版本的依赖并校验哈希。

```bash
./packaging/fetch.sh
./build.sh
(cd dist && sha256sum -c SHA256SUMS)
```

将 `dist/` 中的对应安装包私下交付给自己的用户。安装包和构建目录包含你配置的服务地址。用户点击「登录并注册设备」，在身份窗口确认本机。同一台电脑的应用内登录和账号中心共用独立浏览器会话，可在设置中清除。设备注册与网页登录分别到期。

Windows 安装器需要管理员权限，使用固定的系统服务目录。检测到其他 Tailscale 安装时会拒绝接管。可兼容版本在原目录更新时可保留设备状态。完整卸载会断网，避免通过唯一的远程连接卸载。外层安装程序未签名，部署前请先在测试机验证安装、连接、升级和卸载。

## 隐私和更新

设置中的「检查更新」仅在点击时通过 HTTPS 读取此仓库 main 分支的 `desktop/package.json`。GitHub 能看到来源 IP。请求不附带设备名、用户、当前版本、登录凭据或组网信息，不自动下载或执行代码。检查结果只代表上游源码版本。部署者需审阅源码并重新构建自己的安装包。

自建控制面不等于完全无外部流量。证书签发、DNS、依赖下载和系统组件仍可能访问外部服务。请根据自己的运行环境审计网络行为。

## 授权

本项目原创代码使用 [MIT 许可证](LICENSE)。第三方软件、二进制文件和商标保留各自的许可与权利。再次分发构建产物前，请核对所有依赖的许可和声明。

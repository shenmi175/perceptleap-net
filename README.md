# IsletLink | 屿连

IsletLink 为普通应用提供私有 IP 和域名连接。应用沿用自己的协议、身份验证和数据存储，无需安装专用传输组件。查看 [P0 开发、构建与验收计划](docs/network-extension-plan.md)。

原名 PerceptLeap Net。为兼容原地更新，包名、可执行文件、站点配置路径、GitHub 更新地址和 OIDC 客户端标识继续使用原有名称。

为自建 Headscale 网络提供中文桌面客户端、服务端部署模板和独立管理控制台。支持 Ubuntu 24.04 amd64 和 Windows x64。每个部署者使用自己的域名。GitHub Releases 提供不含实际站点信息的通用安装包，项目不提供公共组网服务。

- 桌面端支持设备登录、同账号设备列表、双栈地址复制、系统 DNS 诊断、后台连接设置、托盘和手动检查更新。参阅 [v0.6.0 使用与验收记录](docs/p0-01-03.md)。
- 控制端使用 [Headscale](https://github.com/juanfont/headscale) 和内置 DERP，部署模板关闭公共 DERP 列表。身份服务独立运行，默认对接 [Authentik](https://github.com/goauthentik/authentik)。
- 管理端使用 [Headscale UI](https://github.com/munmunmiao/headscale-ui)，仅通过管理机 SSH 隧道访问。桌面客户端不需要服务器 SSH 权限。
- 桌面使用 [Electron](https://github.com/electron/electron) 和 [Tailscale](https://github.com/tailscale/tailscale) 网络引擎。本项目独立维护，与上游产品无官方关联。

## 个人设备管理

v0.11.0 在「我的网络」统一显示网络映射中的设备与账号名下的个人记录。点击设备行可展开详情，窄窗口自动切换为单栏。按 Esc 返回列表，Ctrl+F 搜索。右键或点击「⋯」复制地址、查看详情和管理个人设备。注册时间、节点 ID 等位于「技术信息」。在详情中可修改名称、编辑备注。在「更多操作」中可使其他个人设备的登录过期，或确认删除在线或离线设备。改名会影响私网域名，删除会立即断开目标设备。断开本机组网后，只要站点仍可访问、本机身份可识别且账号授权有效，就能管理个人设备。共享设备只读。管理员需先部署[个人设备服务](server/devices/README.md)。

「网络概览」和托盘同名入口显示本机可见的对端，不含本机。点击在线、直连、中继、离线数字可筛选下方拓扑，每页最多五台。在线但没有活动路径的设备单独显示为「路径待确认」。点击设备名进入详情。

私网收发速率从各对端字节计数的差值计算，受「自动刷新设备」控制。最近 1 或 5 分钟的采样保存在内存中，断开连接或切换账号时清空。没有足够样本时显示「—」。仅点击「测试连接」时向选中的在线设备发送三次私网探测，显示平均往返延迟和本次丢包率，不能据此判断应用端口是否可用。

「设置 → 客户端偏好 → 外观」支持跟随系统（默认）、浅色和深色。右上角账号入口分别显示本机组网账号、当前设备管理权限和应用内身份会话。可查看本机是否被记住、会话到期时间与同账号其他活动会话，确认后撤销其他登录。身份服务可能也用于其他应用。撤销会话不删除节点，已签发的短期凭据可能仍有效。

搜索和筛选会关闭不匹配的设备详情。编辑名称或备注时，草稿仅保存在当前程序内存中，切换设备后再选回可继续编辑。保存、取消、退出登录、切换组网身份或完全退出客户端后清除。

已配置同一站点的新电脑直接登录同一账号。在首次接入时，打开已有电脑的「添加设备」，复制站点接入码。在 Ubuntu 首次启动或 Windows 安装时粘贴，核对两个域名并登录。接入码格式为 `islet:网络域名/身份域名`，仅描述站点，不授予权限。已经连接的设备不显示输入邀请码入口。

在「安装程序与旧版配置」下可选择 Ubuntu 或 Windows。点击下载会访问公开 GitHub Releases，校验签名、大小及哈希后保存到下载目录，不自动执行。公开版本落后时请使用本地同版本安装包。导出的 site.json 仅含站点域名，请只交给可信设备。一次性邀请码应在待接入的电脑输入。

账号中心和使用帮助位于「设置 → 账号与帮助」。默认在主窗口内打开账号页面，使用「返回」或 Esc 退出。完成[专属登录流程部署](server/devices/README.md#应用内单点登录)后，设备注册、账号中心和个人设备管理共用一次应用内登录。可信设备可在登录时选择「记住我」保留 30 天。不选择时，完全退出客户端后需重新登录。短期管理会话按需在后台续期，失效后可从设备详情主动登录。注册新设备仍需确认。设置中的「退出登录」清除应用内会话，保留组网连接。选择系统浏览器后，浏览器与应用内的会话各自独立。托盘的「网络设备」直接定位到统一列表的搜索框。NAS 在网络策略允许并下发映射后即可显示，已知标签用于区分共享应用和存储。显示设备不代表已开放全部服务端口。

重装时建议原地更新。若需要先卸载，可在 v0.8.0 及以上版本的设置中选择保留身份。Ubuntu 普通 remove 保留本机密钥、操作用户与站点，purge 清除这些数据。Windows 保留模式会停止并禁用专用服务，重装时验证归属和签名后恢复。彻底移除时请选择清除身份。旧版本的卸载器没有此保护，先原地升级。服务端记录不会随本机卸载自动删除。过期或已被移除的节点仍需重新授权。

设备密钥与网页会话分开保存。应用内卸载会清除当前桌面的身份会话。通过系统工具卸载前，请在设置中清除应用内会话，尤其是在转让设备时。

## NAS 和共享节点

v0.7.0 桌面测试版支持筛选个人设备和共享节点。Agent 独立部署，面向 Linux amd64 的应用入口与存储入口可分别启用。部署前阅读 [访问策略与回滚](access/README.md)、[Docker Agent 使用说明](docker/agent/README.md) 和 [P0-04 / P0-05 验收结果](docs/p0-04-05.md)。这些工具不会在升级桌面端时修改服务器策略。

## 下载和原地更新

在 [GitHub Releases](https://github.com/shenmi175/perceptleap-net/releases/latest) 获取 Windows x64 或 Ubuntu amd64 安装包。旧版 0.4.6 只能提示版本，需手动安装一次。0.5.0 起在「设置 → 更新与卸载 → 检查更新」中选择「下载并安装」，下载时可取消。客户端验证签名、文件大小和 SHA-256 后请求安装确认及系统授权。

- Windows 用户退出托盘程序，在 0.4.3 至 0.4.6 或 0.5.0 至 0.10.0 的原安装目录选择「是，原地更新」。安装器更新客户端和引擎管理脚本，保留当前网络服务、设备状态及用户数据。更早版本使用不同安装架构，卸载重装会清除组网状态。
- Ubuntu 用户退出托盘后执行 `sudo apt install ./perceptleap-net_amd64.deb`。升级时网络服务可能短暂中断，设备密钥保留。不要在仅有的远程组网连接上执行升级。
- 更新会将旧版的控制和身份域名迁移到独立的 site.json，后续升级沿用此文件。网页登录仍受身份服务过期策略约束。无法确认旧配置时请先核对原安装，不要通过卸载来修复登录。
- 如果没有已接入的电脑，或需兼容旧版，可向管理员获取仅包含 network 和 identity 两个域名的 `site.json`，例如 `{"network":"net.example.com","identity":"auth.example.com"}`。必须替换示例域名，不要添加密码。Windows 安装时选择该文件或提前放在安装器旁边，安装后配置保存在 Program Files 下的 PerceptLeap Engine 目录。Ubuntu 首次启动时选择配置文件并核对两个地址，也可以在安装前执行 `sudo install -Dm644 site.json /etc/perceptleap-net/site.json`。仅使用可信管理员提供的地址。
- 所有站点共用同一套安装包。管理员提供站点接入码或 .local/site.json，切勿分发 local.json。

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
```

第 2 节在 `.local/` 下执行。此目录只生成服务端模板、管理脚本和 site.json。使用过旧生成器时，先将原 .local 目录移出仓库妥善备份。更改本地配置或拉取新源码后，在仓库根目录重新生成。生成过程会覆盖工作副本中的模板文件。请勿提交 `local.json`、`.local/`、私钥、服务端密钥或安装包。不要将密钥填进示例文件。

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

回到仓库根目录。客户端构建不依赖 local.json 或 configure.py。构建环境需要 Node.js 22、bash、curl、zip、unzip、dpkg-deb、GNU 核心工具和支持 MSI 解包的 7z。构建会从上游下载固定版本的依赖并校验哈希。

```bash
node --test tests/*.test.js
bash tests/migrate.sh
./packaging/fetch.sh
./build.sh
(cd dist && sha256sum -c SHA256SUMS)
```

将 `dist/` 中对应平台的安装包交付给用户，单独提供站点配置。用户点击「登录并注册设备」，在应用内确认本机。同一台电脑的应用内登录和账号中心共用独立浏览器会话，可在设置中清除。设备注册与网页登录分别到期。

Windows 安装器需要管理员权限，使用固定的系统服务目录。检测到其他 Tailscale 安装时会拒绝接管。可兼容版本在原目录更新时可保留设备状态。完整卸载会断网，避免通过唯一的远程连接卸载。外层安装程序未签名，部署前请先在测试机验证安装、连接、升级和卸载。

## 隐私和更新

只有点击检查或下载时才访问 GitHub Releases。GitHub 能看到来源 IP 和请求的发布文件名。请求不附带用户、设备名、凭据或组网信息。若维护自己的分支，请更换 desktop/updates.js 中的发布源及 desktop/update-public.pem 公钥，并独立管理签名私钥。

维护者在仓库根目录执行 `./build.sh`，再运行 `node packaging/sign-release.cjs /path/to/signing.key` 生成 Ed25519 签名清单。核对包中没有实际部署信息后，将两个安装包、update.json 和 SHA256SUMS 作为 v版本号 的同一正式 Release 发布。严禁上传签名私钥。清单签名用于应用内检查，不能替代 Windows Authenticode 或发行版签名。

自建控制面不等于完全无外部流量。证书签发、DNS、依赖下载和系统组件仍可能访问外部服务。请根据自己的运行环境审计网络行为。

## 授权

本项目原创代码使用 [MIT 许可证](LICENSE)。第三方软件、二进制文件和商标保留各自的许可与权利。再次分发构建产物前，请核对所有依赖的许可和声明。

# 从源码构建安装包

[首页](../README.md) / 构建与分发 · [客户端安装](getting-started.md) · [业务服务器](servers.md)

在 Linux x86_64 构建机操作。所有命令从仓库根目录运行。构建通用包无需配置站点、连接生产服务器或创建 local.json。向同一站点分发时，记录所用提交号，并从匹配的源码构建两端。

```bash
git clone https://github.com/shenmi175/perceptleap-net.git
cd perceptleap-net
git rev-parse HEAD
```

如已克隆，直接进入现有目录并检查 `git status`。从发布标签构建时先确认标签对应的组件。各平台独立编号，不能只凭桌面版本猜测 Docker 或 Android 版本。

各语言资源都随通用安装包分发。翻译维护、协议兼容和打包后检查见[语言设置与翻译维护](localization.md)。

## Ubuntu 和 Windows 桌面

准备 Go 1.24+、Node.js 22.17+、Bash、curl、zip、unzip、dpkg-deb、flock、GNU 核心工具和可解包 MSI 的 7z。使用 `go version`、`node -v` 和 `command -v 7z` 核对环境。首次构建需联网，依赖和中间文件位于 `.cache/`。

```bash
./packaging/fetch.sh
./build.sh
(cd dist && sha256sum -c SHA256SUMS)
dpkg-deb -f dist/perceptleap-net_amd64.deb Version
```

只构建一端时，用 `PLATFORM=linux ./build.sh` 或 `PLATFORM=win32 ./build.sh` 替换上面的第二条命令。单端构建仍需先执行 fetch。打包脚本会保留 dist 中已有的另一端产物，切勿把旧文件当作本次构建成果。

交付 `dist/perceptleap-net_amd64.deb` 或 `dist/PerceptLeap-Net-Setup-x64.exe` 和可信摘要。Windows 外层安装器没有随上述步骤获得 Authenticode 签名。完整测试需在真实系统上验证安装、连接、升级和卸载。

## Linux 原生 Agent

在 Linux amd64 上准备 curl、dpkg-deb、tar、gzip、sha256sum。构建脚本会准备并检查 Linux 引擎。

```bash
./native/build.sh
(cd dist && sha256sum -c isletlink-native-linux-amd64.tar.gz.sha256)
```

把压缩包及同名 `.sha256` 文件交给服务器管理员，按[安装指南](../native/README.md)接入。需要定时更新时另行[建立签名更新源](access-033.md#自建签名更新源)。

## Docker Agent

使用 Linux amd64 Docker 构建机，准备 Go、curl、dpkg-deb、tar 和 sha256sum。先获取基础镜像，检查本机镜像 ID 与 [build.sh](../docker/agent/build.sh) 中已审核的值。

```bash
docker pull python:3.10-slim-bookworm
docker image inspect python:3.10-slim-bookworm --format '{{.Id}}'
bash docker/agent/build.sh
bash docker/agent/package.sh
(cd dist/agent-0.8.0 && sha256sum -c SHA256SUMS)
```

镜像标签可变化。如果 ID 不匹配，先独立审核镜像来源和版本，确认后才用 `ISLETLINK_BASE_ID` 指定批准的完整 ID。不要自动用刚拉取的值跳过审核。

交付 `dist/agent-0.8.0/` 内的 `install-agent.sh`、`IsletLink-Agent-linux-amd64.tar.gz` 和 `SHA256SUMS`。仓库内的同名脚本是模板，打包时才会填入摘要。[接入现有 Docker 服务](servers.md)

## NAS HTTPS 网关与本地试用包

先看[部署模板](../docker/nas/README.md)。执行 `bash docker/nas/package.sh` 打包脚本、模板、说明与内部校验清单。网关包不含业务镜像、站点地址、私钥和 CA 数据。需要提前准备固定摘要的 Caddy 镜像或允许首次拉取。

完成桌面、Android、原生 Agent、Docker Agent 和网关构建后，执行 `bash packaging/trial.sh bundle`。它会校验客户端和服务器包，将同版本产物整理到 dist/桌面版本号/ 下，生成 SHA256SUMS.all。该目录只用于离线试用，独立于公开版的更新清单和自动更新源。

## Android

使用独立的 [Android 构建环境](../mobile/android/README.md#构建)。在仓库根目录运行 `mobile/android/build.sh`，产物位于 `dist/版本号/`。备份 `.local/android/` 中的签名材料，只分发 APK 和可信摘要。

## 更新与隐私

- 桌面自动检查开启后会定期联系 GitHub。直接访问失败时可能通过配置的代理重试。GitHub 能看到请求来源和发布文件名。检查更新、下载安装包和组网是独立操作。
- 自维护分支需要核对桌面和 Go 服务使用的发布源与更新公钥。检查 `desktop/updates.js` 和 `agent/`，保持 `desktop/update-public.pem` 与 `agent/update-public.pem` 相同。不要把更新私钥放进仓库。
- 维护者需将两端桌面包和同版本 Android APK 放在一起。运行 `bash packaging/trial.sh collect` 验证并归集，再用 `node packaging/sign-release.cjs /path/to/signing.key dist/0.36.0` 生成并验证三端签名清单，按实际版本替换目录。正式附件包括三个客户端安装包、`update.json` 和 `SHA256SUMS`。原生 Agent 和独立的 NAS 网关压缩包随主版本发布，各自附带 SHA-256 文件，并列入正式版 SHA256SUMS。原生 Agent 的自动更新使用独立的站点签名，Docker 单独发布。应用内签名校验与操作系统的发布者签名是不同机制。
- 构建会清理本次临时解压目录。保留依赖缓存可以加快下次打包。不要将整个工作目录交给用户。

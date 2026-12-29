# 版本与开发记录

[返回首页](../README.md) · [当前使用指南](getting-started.md)

历史记录描述当时的实现。各平台独立构建，版本号与 GitHub 已发布附件可能不同。

**[v0.37.0](https://github.com/shenmi175/perceptleap-net/releases/tag/v0.37.0)** 重构 [Android 客户端](../mobile/android/README.md)。独立设置页可调整外观、私网 DNS、连接恢复和更新偏好。设备支持搜索、收藏和路径检测。在线更新增加进度、暂停、续传和安装前复核。桌面、原生 Linux Agent 与手机版本同步，Docker Agent 继续使用 0.8.0。

**[v0.36.0](https://github.com/shenmi175/perceptleap-net/releases/tag/v0.36.0)** 和 **[Docker Agent 0.8.0](https://github.com/shenmi175/perceptleap-net/releases/tag/agent-v0.8.0)** 带来[桌面、Android、安装器和运维工具的中英文支持](localization.md)，并包含下列 0.35.0 试用功能。已有站点请先备份并更新[设备服务](../server/devices/README.md)。

[0.35.0 本地试用 · 全网策略、挂失、自动恢复与私网服务](infrastructure-035.md)

[0.34.0 私网测速、端口监测、路径切换与恢复](net-01-07.md)

[0.33.0 访问策略矩阵、设备分组、UDP 与签名更新](access-033.md)

[Linux 原生 Agent](../native/README.md) 将宿主机接入私网。[Docker Agent](../docker/agent/SERVER.md) 仅共享指定服务。桌面 0.32.0 试用版在设备详情管理服务器名称、备注、移除、同账号继承与双向 TCP 授权。

0.26.0 试用版加入[桌面扫码配对、接入恢复与跨平台交付](cross-platform-026.md)。

[Android 客户端与构建说明](../mobile/android/README.md)

0.24.2 试用版固定本机连接卡片布局，过滤切换时迟到的连接状态。设备列表显示当前路径，探测结果、延迟和时间在设备详情查看。

0.24.1 试用版将网络健康详情和图表游标读数改为浮层，保留概览布局与滚动位置。

0.24.0 试用版加入[网络健康卡、节点对比和同步时间轴](ux-06.md)。

0.23.0 试用版更新[设备工作区、网络概览、快捷搜索和托盘浮窗](ux-05.md)。

0.22.0 试用版加入[网络自愈与诊断](p0-09-health.md)。

0.21.0 试用版重点更新[桌面布局、后台调度和可视化](ux-04.md)。

0.20.0 试用版新增[独立后台服务、监测统计与本机接口](inf-02.md)。

0.19.0 试用版新增[自动化与后台运行、质量历史、更新策略](ux-03.md)。

0.18.1 调整[桌面设备访问、配对、诊断与快捷操作](ux-02.md)。本文操作路径以试用版为准，公开安装包以 Releases 页面为准。

0.17.1 为 GitHub 更新检查与安装包下载增加直连失败后的代理重试。

0.17.0 新增[可选的服务器加密自动备份和离线恢复](../server/backup/README.md)，默认关闭。

0.16.0 改进[双端配对、设备缓存、DNS 与网络恢复诊断](p0-09.md)。

0.15.0 新增[设备状态事件刷新、私网可达性和指定 TCP 服务检查](p0-08.md)。参阅[功能复查与未完成的验收](review-0.15.md)。

0.14.0 新增[链路质量监测与设备权限后台同步](p0-07.md)。

0.13.1 提供[授权有效期倒计时与网络自动恢复](p0-06.md)。管理 API 密钥自动轮换需在设备服务升级后单独执行 `./deploy.sh rotation`。

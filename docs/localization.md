# 语言设置与翻译维护

[首页](../README.md) · [安装指南](getting-started.md) · [构建指南](build.md)

从 [v0.36.0](https://github.com/shenmi175/perceptleap-net/releases/tag/v0.36.0) 开始，屿连提供简体中文和 English。语言资源随程序安装，切换时无需联网下载翻译。每台设备独立保存偏好。若正在使用公开旧版，先核对[版本记录](history.md)。

## 切换语言

| 环境 | 操作 | 何时生效 |
| --- | --- | --- |
| Ubuntu、Windows | 在初次接入界面选语言，或进入「设置 → 常规 → 语言」。也可按 Ctrl + K 搜索「语言」或 `language` | 立即刷新窗口、快捷面板和托盘。无需断开私网或再次登录 |
| Android | 选择「设置 → 语言」。Android 13 及以上也可以使用系统的应用语言设置 | 刷新应用界面和正在运行的 VPN 通知。切换语言无需重新配对 |
| Windows 安装和卸载 | 安装器根据系统语言显示中文或英文 | 应用内的选择独立生效 |
| 设备管理授权完成页 | 新版设备服务读取浏览器的 `Accept-Language` | 下次打开时生效。独立身份服务的登录页使用其自身语言设置 |
| Linux 原生 Agent、Docker 管理和 NAS 命令 | 给本次命令指定 `ISLETLINK_LANG` | 仅影响对应命令的屿连提示。已启动的进程保留自己的环境 |

桌面默认跟随系统，按系统首选语言列表匹配。没有可用语言时显示简体中文。更改系统语言后可完全退出托盘并重新打开。Android 8 至 12 在本机保存应用设置，清空应用数据会同时删除设备身份，请勿用这种方式切换语言。

操作示例，按已安装的组件选择执行。Docker 与 NAS 命令需从各自的安装目录运行。

```bash
sudo ISLETLINK_LANG=en isletctl status
ISLETLINK_LANG=zh-Hans ./serverctl status
ISLETLINK_LANG=en ./nasctl --help
```

命令按 `ISLETLINK_LANG`、`LC_ALL`、`LC_MESSAGES`、`LANG` 的顺序读取首个非空值。英语地区标签如 `en_US.UTF-8` 使用英文，当前其余值使用中文。JSON 字段、命令、引擎原始诊断和第三方工具输出保持原样。组网码、设备名、服务名、备注和地址也会原样保留。

## 维护桌面文案

[语言清单](../desktop/locales/manifest.json)列出随包受信任的语言。每个目录以规范语言标签命名，每个 JSON 文件对应一个功能模块。比如 `common.minutesAgo` 对应 [中文 common.json](../desktop/locales/zh-Hans/common.json) 和 [英文 common.json](../desktop/locales/en/common.json) 的 `minutesAgo` 字段。中文只需 `other`，英文要区分单数与复数。

```json
{
  "minutesAgo": {
    "one": "{count} minute ago",
    "other": "{count} minutes ago"
  }
}
```

- 用完整句子和命名参数。各语言可调整参数顺序。用 `L('common.minutesAgo', {count: minutes})` 传入数值，用 `L.fixed`、`L.number`、`L.list` 和 `L.locale` 格式化显示内容。保留传输和排序所需的原始值。
- HTML 使用 `data-i18n`、`data-i18n-title`、`data-i18n-aria-label` 和 `data-i18n-placeholder`。图标旁的文字可用 `<!--i18n:common.refresh-->` 定位。动态提示使用 `L.show(element, key, args)`，模块级文本表使用 `L.table`。复杂视图在 `L.onChange` 中按现有数据重新绘制，保留输入、焦点、选择和进行中的操作。
- [加载器](../desktop/i18n.js)在主进程读取本地资源。页面只接收数据，翻译按纯文本插入。新增语言时在清单登记标签，复制一套模块并翻译，设置 `language.autonym` 为该语言的自称。两个选择器都从清单生成。缺词时运行时回退中文，测试仍要求随包语言完整。可参考[第三语言的隔离测试](../tests/i18n.test.js)，该测试只在临时目录添加语言。
- 日期、数字和复数需用目标语言实测。引入新文字方向时也要检查布局、箭头、键盘导航和混排的地址。为新的地区或字形变体增加匹配顺序测试。

## 添加其他平台的语言

| 范围 | 改动位置 |
| --- | --- |
| Android | 对照 [默认字符串](../mobile/android/res/values/strings.xml) 添加 `values-<语言>/strings.xml`。复数用 `plurals`，保留 `%1$s` 和 `%1$d` 等位置与类型。同步 [locales_config.xml](../mobile/android/res/xml/locales_config.xml)、[AppLanguage](../mobile/android/src/link/islet/app/AppLanguage.java) 的标签与选项、资源测试。构建时自动从默认中文生成 `values-zh` |
| 安装器和系统入口 | 在 [NSIS 资源](../packaging/windows/locales.nsh) 中添加对应的 LangString，在 [setup.nsi](../packaging/windows/setup.nsi) 启用 MUI 语言，保留安装路径变量、服务名和旧版识别逻辑。同步 Ubuntu 的桌面入口和安装测试 |
| 服务端、运维命令 | [完成页](../server/devices/messages.mjs)按请求语言和权重选择文本。原生与 Docker 共用 [fleet.py](../docker/agent/fleet.py) 里的消息表。独立分发的安装脚本、NAS 工具、配置向导和恢复工具带有各自的本地消息表，新增语言时同时更新选择规则 |

[Android 应用语言](https://developer.android.com/guide/topics/resources/app-languages)与[字符串资源](https://developer.android.com/guide/topics/resources/string-resource)介绍了系统选择器和数量规则。桌面系统语言入口见 [Electron app](https://www.electronjs.org/docs/latest/api/app#appgetpreferredsystemlanguages)，安装器资源见 [NSIS LangString](https://nsis.sourceforge.io/Docs/Chapter4.html#langstring)。

## 保持协议和历史兼容

- 新事件使用稳定的 `code`、`severity` 和 `params`。以代码做筛选、分组与策略判断。服务接口、数据库身份、命令行参数和权限值不随显示语言改变。
- [旧事件映射](../agent/legacy-events.json)和[旧备份消息](../desktop/locales/legacy.v1.json)是旧协议的固定值，翻译时保持原样。已识别的旧事件按当前语言重绘。未知历史记录保留原文。新旧客户端可以继续读取三列历史表，结构化元数据由新版本单独维护。
- 界面翻译可在不更新服务器的情况下使用。旧设备服务的网页可能仍显示中文。切换语言无需更换站点、密钥或网络授权。

## 验证

从项目根目录执行下列离线检查。安装包检查需先按构建指南准备各端产物、7z、dpkg-deb 和 Android Build Tools 36.0.0。

```bash
node --test tests/i18n.test.js tests/paths.test.js
python3 tests/localization.py
```

```bash
bash packaging/trial.sh bundle
python3 tests/localization.py --packages
```

图形回归需安装 Playwright，使用与项目版本匹配且未打包应用的独立 Electron。先将 `ELECTRON` 指向该运行时的绝对路径，在有显示器或 Xvfb 的隔离环境运行。测试使用临时配置与模拟数据。

```bash
node tests/i18n.cjs
node tests/pair-review.cjs
node tests/network-services.cjs
```

手动复核首次接入、切换时尚未提交的表单、权限确认、窄窗口、英文长句、系统托盘和旧记录。Windows 在真实系统检查安装、覆盖升级与卸载。Android 在切换语言前后确认私网仍连接、通知文字正确，必要时分别验证 Android 13 前后的语言设置。

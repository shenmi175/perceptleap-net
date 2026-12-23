# P0-04 · NAS 访问控制

接入普通 Linux 服务器请参考 [Agent 服务器模式](../docker/agent/SERVER.md)。使用 server.py 在当前 JSON 策略上增量生成专用标签和逐端口规则。不要在已有服务器规则的站点直接用 NAS 模板覆盖当前策略。

适用于本项目的 Headscale 0.29.8 数据库策略。默认模板继续支持个人设备互访，NAS 由管理员签发带单一标签的一次性密钥。标签所有者列表为空，不授予普通用户自行申请标签的权限。

| 来源 | 允许的目标 |
| --- | --- |
| 未打标签的个人设备 | 同一用户的个人设备，保留原策略 |
| web_users 列出的账号 | tag:islet-app 的 TCP 443 |
| storage_addresses 列出的单个源 IP | tag:islet-storage 的 TCP 445 |
| 其余来源 | 无新增 NAS 权限 |

账号使用 Headscale 实际用户名加 @ 或完整邮箱。存储来源按私网地址授权，不能将它当成设备永久身份。双栈电脑需分别添加两个地址。删除节点、回收地址或换机前先撤销地址授权，避免新节点继承。SMB 仍须设置 NAS 账号和目录权限。请勿把同一节点同时分配给两个标签。

## 在管理机生成候选文件

```bash
cp access/example.json access/local.json
# 编辑两组授权，空数组表示不授权
python3 access/policy.py access/local.json > access/local-policy.json
```

生成的是完整替换策略。若现网还有其他 ACL、组、标签、路由或 SSH 配置，应先通过 Headscale 导出完整策略，手工合并并核对所有放行规则。添加窄规则不会抵消既有宽授权。对来自现网的配置只在受保护的目录中操作。

## 在控制端执行

将 manage.py 和复核过的候选文件保存在控制端仅管理员可读的维护目录。脚本默认使用 /opt/perceptleap-net/compose.yaml，可用 --compose 指定。使用受信的管理连接，避免通过唯一的组网连接操作。

```bash
python3 manage.py plan local-policy.json
# 将 PLAN 设为上一步打印的目录
diff -u "$PLAN/previous.hujson" "$PLAN/candidate.hujson"
python3 manage.py apply "$PLAN"
# 需要恢复并确认现网未被他人修改时执行
python3 manage.py rollback "$PLAN"
```

plan 使用在线用户和节点检查候选与备份。无可回滚的有效策略时拒绝执行。apply 与 rollback 写前比对现网，写后回读。检查与写入之间没有原子锁，操作期间应避免其他管理员并发修改。更改后用新连接验证允许、拒绝和撤权。脚本不吊销应用会话。普通部署和升级不会自动运行这些命令。

"""Opt-in, outbound only. Never accept commands or backend addresses from the API."""
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import time
from urllib.parse import urlsplit

TOKEN = Path('/state/fleet.json')
BOOT = Path('/tmp/enroll.key')

# Both native and container installations already ship this module. Keep
# the native update file set stable for older updaters.
MESSAGES = {
    "zh-Hans": {
        "name_invalid": "名称请使用小写字母开头的主机名，最长 47 位。",
        "existing_identity": "已有身份，请运行 isletctl status 或 systemctl restart isletlink-native。",
        "network_code": "组网码：",
        "full_code": "请粘贴包含站点域名的完整组网码。",
        "wrong_binding": "站点或标签不匹配，已停止。",
        "not_unique": "未找到唯一可见节点。",
        "native_only": "仅支持无映射的专属服务器身份。",
        "engine_stopped": "网络引擎已退出。",
        "engine_start": "网络引擎未就绪。",
        "report_ok": "健康上报已恢复。",
        "report_retry": "健康上报失败，30 秒后重试。",
        "use_sudo": "请使用 sudo isletctl。",
        "site_join": "接入站点 {host}",
        "native_failed": "Agent 未就绪，请检查网络和服务日志。{reason}",
        "engine_waiting": "本机引擎不可用，等待恢复。",
        "engine_unresponsive": "本机引擎无响应，需要重启。",
        "engine_back": "本机引擎已恢复。",
        "pair_failed": "配对未获批准、组网码已失效或请求过于频繁。",
        "service_config": "请检查站点版本、网络和服务配置。",
        "service_changed": "服务映射已变更，请恢复注册时的映射。",
        "fresh_identity": "首次接入需要空的状态卷。",
        "wrong_site": "请检查组网码和安装时配置的站点。",
        "pair_response": "配对响应无效。",
        "pair_waiting": "等待主设备批准加入…",
        "enroll_response": "注册响应无效。",
        "approved": "已批准，正在启动 Agent。",
        "pair_timeout": "配对等待超时。",
        "format_ports": "TCP_SERVICES 格式示例 443=web:8443,8080=api:8080",
        "invalid_ports": "监听端口无效或重复。",
        "backend_alias": "请使用专用的 Docker 后端别名。",
        "https_origin": "CONTROL_URL 必须明确指定 HTTPS 站点。",
        "control_port": "控制服务器端口无效。",
        "private_control": "请使用自己的私有控制服务器。",
        "invalid_node": "NODE_NAME 无效。",
        "server_name": "服务器名应以字母开头，最长 47 位。",
        "target_required": "APP_TARGET 必须指定 Docker 服务名和端口。",
        "invalid_role": "ROLE 无效。",
        "wrong_tag": "控制服务器或标签不符，请核对注册密钥的唯一标签。",
        "monitor_restart": "正在单独重启监控。",
        "state_changed": "当前状态属于其他配置。请使用原设置或新状态卷。",
        "fresh_volume": "首次接入需要空的状态卷和 credentials/auth.key。",
        "needs_login": "需要登录，重新注册前请检查设备是否过期或已被撤销。",
        "forward_failed": "转发配置验证失败。",
        "bad_command": "请使用 validate、status、check、keepalive 或 health。",
        "keepalive_usage": "在 Docker 服务器上使用 serverctl keepalive status、on 或 off。",
        "keepalive_service": "请先配置服务。",
        "engine_state": "引擎状态 {state}",
        "agent_ready": "已就绪 {tag} TCP {ports}",
        "no_ports": "无",
        "agent_failed": "Agent 已停止，请检查凭据、状态卷和网络。{reason}",
        "updated": "已更新并验证。",
        "current": "已是最新版本。",
        "migration_failed": "需要单个已接入、没有服务映射和符号链接的 Agent。"
    },
    "en": {
        "name_invalid": "Use a hostname beginning with a lowercase letter, up to 47 characters.",
        "existing_identity": "An identity already exists. Run isletctl status or systemctl restart isletlink-native.",
        "network_code": "Network code: ",
        "full_code": "Paste the full network code, including the domain.",
        "wrong_binding": "Site or tag mismatch. Stopped.",
        "not_unique": "Could not find a unique visible device.",
        "native_only": "A dedicated server identity without service mappings is required.",
        "engine_stopped": "Network engine stopped",
        "engine_start": "Network engine is not ready.",
        "report_ok": "Health reporting restored",
        "report_retry": "Health report unavailable. Retrying in 30s.",
        "use_sudo": "Run sudo isletctl.",
        "site_join": "Joining {host}",
        "native_failed": "Agent unavailable. Check your network and service logs. {reason}",
        "engine_waiting": "Local engine unavailable. Waiting for recovery.",
        "engine_unresponsive": "Local engine unresponsive. Restart required.",
        "engine_back": "Local engine recovered.",
        "pair_failed": "Pairing was declined, the network code expired or requests are too frequent.",
        "service_config": "Check the site version, network and service settings.",
        "service_changed": "Managed service mapping changed. Restore the registered mapping.",
        "fresh_identity": "Expected fresh enrollment with an empty state volume",
        "wrong_site": "Check the network code and the site you configured at installation.",
        "pair_response": "Invalid pairing response",
        "pair_waiting": "Waiting for approval on the primary device…",
        "enroll_response": "Invalid enrollment response",
        "approved": "Approved. Starting Agent…",
        "pair_timeout": "Pairing timed out.",
        "format_ports": "Expected TCP_SERVICES like 443=web:8443,8080=api:8080",
        "invalid_ports": "Invalid or duplicate listen port",
        "backend_alias": "Use a dedicated Docker backend alias",
        "https_origin": "CONTROL_URL must be an explicit HTTPS origin",
        "control_port": "Invalid controller port",
        "private_control": "Use your private controller",
        "invalid_node": "Invalid NODE_NAME",
        "server_name": "Use a server name starting with a letter, up to 47 characters",
        "target_required": "APP_TARGET must be a Docker service name and port",
        "invalid_role": "Invalid ROLE",
        "wrong_tag": "Controller or node tag mismatch. Check the single-tag enrollment key.",
        "monitor_restart": "Restarting monitoring independently.",
        "state_changed": "State belongs to another configuration. Use the original settings or a new volume.",
        "fresh_volume": "Provide a fresh state volume and credentials/auth.key for enrollment",
        "needs_login": "Login required. Inspect expiry or revocation before re-enrolling.",
        "forward_failed": "Forwarding configuration failed verification",
        "bad_command": "Expected validate, status, check, keepalive or health",
        "keepalive_usage": "Use serverctl keepalive status, on or off on a Docker server",
        "keepalive_service": "Configure a service first",
        "engine_state": "Engine: {state}",
        "agent_ready": "Ready: {tag} TCP {ports}",
        "no_ports": "none",
        "agent_failed": "Agent stopped. Check credentials, volume and network. {reason}",
        "updated": "Updated and verified",
        "current": "Already current",
        "migration_failed": "Expected one enrolled Agent without service mappings or symlinks"
    }
}


def language(environment=None):
    env = os.environ if environment is None else environment
    raw = next((env[key] for key in ('ISLETLINK_LANG','LC_ALL','LC_MESSAGES','LANG') if env.get(key)), '')
    lang = re.split(r'[-_.@]', raw, 1)[0].lower()
    return next((code for code in MESSAGES if code.split('-')[0] == lang), 'zh-Hans')


def text(key, **values):
    return MESSAGES[language()][key].format(**values)


def failure(exc, fallback):
    # Only known errors carry display keys. Never display untrusted server data.
    key = str(exc) if type(exc) is ValueError else ''
    if key in MESSAGES['zh-Hans'] and '{' not in MESSAGES['zh-Hans'][key]:
        return text(key)
    return text(fallback, reason=type(exc).__name__)


class EngineWatch:
    """A failed local API is different from an unavailable control site."""

    def __init__(self, timeout=90, clock=time.monotonic):
        self.timeout = timeout
        self.clock = clock
        self.first = None

    def failed(self):
        now = self.clock()
        if self.first is None:
            self.first = now
            print(text('engine_waiting'), flush=True)
        if now - self.first >= self.timeout:
            raise ValueError('engine_unresponsive')

    def success(self):
        if self.first is not None:
            print(text('engine_back'), flush=True)
            self.first = None


def send(cfg, **data):
    site = urlsplit(cfg['url'])
    conn = http.client.HTTPSConnection(site.hostname, site.port, timeout=12, context=ssl.create_default_context())
    try:
        conn.request('POST', '/_islet/devices/agent',
                     json.dumps(dict(name=cfg['name'], **data)),
                     {'Content-Type':'application/json','X-Islet-Client':'agent'})
        res = conn.getresponse()
        if res.status in (403, 409, 410, 429) and data.get('op') in ('pairStart', 'pairPoll'):
            print(text('pair_failed'), flush=True)
            raise SystemExit(42)
        if res.status != 200:
            raise ValueError('service_config')
        return json.loads(res.read(8192))
    finally:
        conn.close()

def prepare(cfg, key):
    if 'services' not in cfg:
        return key
    raw = os.environ.get('TCP_SERVICES','')
    if TOKEN.exists():
        if json.loads(TOKEN.read_text())['routes'] != raw:
            raise ValueError('service_changed')
        return key if key.is_file() else BOOT
    return key

def monitor(cfg, inspect):
    token = json.loads(TOKEN.read_text())['token']
    failed = False
    while True:
        try:
            info = inspect(cfg, True)
            if info['ready']:
                BOOT.unlink(missing_ok=True)
                send(cfg, op='report', token=token, id=str(info['id']),
                     health=[entry['tcp'] for entry in info['backends']])
                if failed:
                    print(text('report_ok'))
                failed = False
        except Exception:
            if not failed:
                print(text('report_retry'))
            failed = True
        time.sleep(30)


def claim(cfg, key, entry=None):
    import sys
    os.umask(0o077)
    if 'services' not in cfg or any(TOKEN.parent.iterdir()) or key.exists():
        raise ValueError('fresh_identity')
    host, sep, value = (entry if entry is not None else sys.stdin.readline(320)).strip().rpartition('/')
    code = value.upper().replace('-', '')
    if not re.fullmatch('[2-9A-HJ-NP-Z]{12}', code) or (sep and host.lower() != urlsplit(cfg['url']).hostname):
        print(text('wrong_site'), flush=True)
        raise SystemExit(42)
    raw = os.environ.get('TCP_SERVICES', '')
    invite = send(cfg, op='pairStart', number='000000000', routes=raw, code=code, kind=cfg.get('kind','docker'))
    if not re.fullmatch('[0-9]{9}', invite['number']) or not re.fullmatch('[a-f0-9]{48}', invite['ticket']):
        raise ValueError('pair_response')
    req = dict(number=invite['number'], routes=raw)
    print(text('pair_waiting'), flush=True)
    deadline = time.monotonic() + 310
    while time.monotonic() < deadline:
        time.sleep(2)
        try:
            result = send(cfg, op='pairPoll', ticket=invite['ticket'], **req)
        except (OSError, http.client.HTTPException):
            continue
        if result.get('state') == 'pending':
            continue
        if not re.fullmatch('[a-f0-9]{64}', result['token']) or not result['key']:
            raise ValueError('enroll_response')
        with key.open('x') as stream:
            stream.write(result['key'])
        key.chmod(0o400)
        TOKEN.write_text(json.dumps(dict(token=result['token'], routes=raw)))
        print(text('approved'), flush=True)
        return
    print(text('pair_timeout'), flush=True)
    raise SystemExit(42)

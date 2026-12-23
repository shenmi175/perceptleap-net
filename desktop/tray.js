// Keep native menu construction independent of Electron and the engine.
const separator=()=>({type:'separator'})
const label=value=>String(value).replace(/[\r\n\t]/g,' ').replaceAll('&','&&')
function trayStatus(s){
  const on=s.state==='Running'
  return on?(s.self?.online===false?'等待网络恢复':s.stale?'等待控制端同步':s.hasWarnings?'已连接 · 查看网络健康':'已连接'):
    s.auth?'等待确认':({Stopped:'已断开',NeedsLogin:'未登录',Starting:'正在连接',NoState:'正在启动',Foreign:'其他网络',NeedsMachineAuth:'等待批准'})[s.state]||'服务不可用'
}
function menuModel(s,version,installed,run){
  const on=s.state==='Running'
  const status=trayStatus(s)
  const item=(label,action,value)=>({label,click:()=>run(action,value)})
  const open=(text,page)=>item(text,'open',page)
  const items=[open('打开 IsletLink | 屿连','show'),item('快速访问','mini'),{label:status+'   ·   v'+version,enabled:false}]
  if(installed)items.push(item('重启桌面以使用 v'+installed,'restart',installed))
  items.push(separator())
  if(on||s.state==='Starting')items.push(item(on?'断开连接':'取消连接','disconnect'))
  else if(s.auth)items.push(item('继续登录','connect'))
  else if(['Stopped','NeedsLogin'].includes(s.state))items.push(item(s.state==='Stopped'?'连接网络':'登录并连接','connect'))
  else items.push(open('查看网络状态','home'))
  if(on){
    const self=s.self||{}
    if(self.ip)items.push(item('复制本机 IP   '+self.ip,'copy',self.ip))
    if(self.dns)items.push(item('复制本机域名','copy',self.dns))
    const nodes=[...(s.peers||[]),...(s.shared||[])].filter(n=>n.ip).sort((a,b)=>Number(b.online)-Number(a.online))
    if(nodes.length){
      const submenu=nodes.slice(0,12).map(n=>item((n.online==null?'待确认':n.online?'在线':'离线')+'   '+label(n.name)+'   '+n.ip,'copy',n.ip))
      if(nodes.length>12)submenu.push(separator(),open('查看全部设备','home'))
      items.push({label:'复制设备 IP',submenu})
    }
    items.push(open('地址与 DNS','dns'))
  }
  items.push(separator(),open('网络概览','overview'),open('网络设备 · 搜索','devices'),open('添加设备','addDevice'),open('设置','settings'),
    open('检查更新','updates'),separator(),
    ...(on?[{label:process.platform==='win32'&&!s.unattended?'退出桌面后可能断开组网':'退出桌面后仍保持组网',enabled:false}]:[]),item('退出桌面程序','quit'))
  return {tooltip:'IsletLink | 屿连 · '+status+' · v'+version,items}
}
module.exports={menuModel,trayStatus}

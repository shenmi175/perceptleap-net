const L=require('./i18n')
// Keep native menu construction independent of Electron and the engine.
const separator=()=>({type:'separator'})
const label=value=>String(value).replace(/[\r\n\t]/g,' ').replaceAll('&','&&')
function trayStatus(s){
  const on=s.state==='Running'
  return on?(s.self?.online===false?L('network.waiting'):s.stale?L('tray.syncing'):s.hasWarnings?L('tray.warning'):L('common.connected')):
    s.auth?L('tray.pending'):({Stopped:L('common.disconnected'),NeedsLogin:L('tray.signedOut'),Starting:L('network.connecting'),NoState:L('tray.starting'),Foreign:L('tray.other'),NeedsMachineAuth:L('network.awaiting')})[s.state]||L('settings.noService')
}
function menuModel(s,version,installed,run){
  const on=s.state==='Running'
  const status=trayStatus(s)
  const item=(label,action,value)=>({label,click:()=>run(action,value)})
  const open=(text,page)=>item(text,'open',page)
  const items=[open(L('tray.open'),'show'),item(L('tray.quick'),'mini'),{label:status+'   ·   v'+version,enabled:false}]
  if(installed)items.push(item(L('tray.restart',{version:installed}),'restart',installed))
  items.push(separator())
  if(on||s.state==='Starting')items.push(item(on?L('common.disconnect'):L('tray.cancel'),'disconnect'))
  else if(s.auth)items.push(item(L('common.continueLogin'),'connect'))
  else if(['Stopped','NeedsLogin'].includes(s.state))items.push(item(s.state==='Stopped'?L('common.connectNetwork'):L('tray.login'),'connect'))
  else items.push(open(L('tray.status'),'home'))
  if(on){
    const self=s.self||{}
    if(self.ip)items.push(item(L('tray.localIp',{ip:self.ip}),'copy',self.ip))
    if(self.dns)items.push(item(L('tray.localName'),'copy',self.dns))
    const nodes=[...(s.peers||[]),...(s.shared||[])].filter(n=>n.ip).sort((a,b)=>Number(b.online)-Number(a.online))
    if(nodes.length){
      const submenu=nodes.slice(0,12).map(n=>item((n.online==null?L('common.pending'):n.online?L('common.online'):L('common.offline'))+'   '+label(n.name)+'   '+n.ip,'copy',n.ip))
      if(nodes.length>12)submenu.push(separator(),open(L('tray.devices'),'home'))
      items.push({label:L('tray.copy'),submenu})
    }
    items.push(open(L('tray.dns'),'dns'))
  }
  items.push(separator(),open(L('common.overview'),'overview'),open(L('tray.find'),'devices'),open(L('common.addDevice'),'addDevice'),open(L('common.settings'),'settings'),
    open(L('updates.check'),'updates'),separator(),
    ...(on?[{label:process.platform==='win32'&&!s.unattended?L('tray.mayDisconnect'):L('tray.staysConnected'),enabled:false}]:[]),item(L('tray.quit'),'quit'))
  return {tooltip:L('tray.tooltip',{status,version}),items}
}
module.exports={menuModel,trayStatus}

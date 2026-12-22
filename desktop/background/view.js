const automation=(()=>{
 const fields=['silentStart','autoRecover','smart','targets','interval','history','retention','autoDNS',
   'batterySaver','meteredSaver','autoCheck','autoDownload','scheduledInstall','installHour']
 let last='',current={},lastRevision,configured=false
 const input=k=>document.getElementById(k)
 const checked=k=>input(k).checked
 function dependencies(){
   for(const [key,parent] of Object.entries({silentStart:'startup',targets:'smart',interval:'smart',
     retention:'history',autoDownload:'autoCheck',scheduledInstall:'autoDownload',installHour:'scheduledInstall'})){
     input(key).closest('label').hidden=!checked(parent)
   }
   input('smartHint').textContent=checked('smart')?'自动检测设备连接质量':'关闭时只读取已有状态'
 }
 function message(msg){
   if(!msg)return
   input('updateResult').textContent=msg.message
   input('updateActions').hidden=!msg.available
   input('installUpdate').textContent=msg.ready?'安装已验证的更新':'下载并安装'
   input('stopCheck').hidden=!msg.busy
   input('stopCheck').textContent=msg.busy?'取消':'取消检查'
   input('checkUpdates').disabled=!!msg.busy
 }
 function setup(prefs){
   configured=!!prefs.configured
   input('installHour').replaceChildren(...Array.from({length:24},(_,i)=>{
     const hour=String(i).padStart(2,'0')
     return new Option(hour+':00',hour)
   }))
   for(const key of fields){
     const control=input(key),attr=control.type==='checkbox'?'checked':'value'
     if(prefs[key]!==undefined)control[attr]=prefs[key]
     let previous=control[attr]
     control.onchange=async()=>{
       control.disabled=true
       const r=await network.call('setting',{key,enabled:control[attr]}).catch(()=>({error:'设置保存失败'}))
       control.disabled=false
       if(r.error){control[attr]=previous;notify(r.error)}
       else{
         previous=control[attr]
         if(!checked('autoCheck'))input('autoDownload').checked=false
         if(!checked('autoDownload'))input('scheduledInstall').checked=false
         if(configured)refresh()
       }
       dependencies()
     }
   }
   input('startup').addEventListener('change',dependencies)
   dependencies()
   network.onAutomatic(message)
   message(prefs.autoMessage)
 }
 function context(){
   if(!configured||!data.self?.nodeId){last='';return}
   const value={dashboard:view==='overview',owner:data.self.nodeId,site:data.siteId,pins:shortcuts.pins(),
     historyNode:view==='overview'?input('availabilityNode').value:null,detail:view==='home'?detailRef?.nodeId:null,overview:view==='overview'?input('qualityTarget').value:null,
     manual:view==='overview'&&overview.monitoring()}
   const key=JSON.stringify(value)
   if(key===last)return
   last=key
   network.call('context',value).catch(()=>{last=''})
 }
 function sample(meta){
   current=meta||{}
   insights.status(current)
   const serviceLabel=current.unavailable?'后台服务不可用 · 自动监测已暂停，正在重试':current.agent?(current.paused?'已暂停主动探测':'后台服务正常'):'等待服务状态'
   if(input('agentState').textContent!==serviceLabel)input('agentState').textContent=serviceLabel
   input('historyStats').hidden=!current.stats
   const volume=v=>(v/1048576).toFixed(2)+' MiB'
   input('statsRows').replaceChildren(...(current.stats||[]).map(r=>{
     const row=document.createElement('p')
     row.textContent='近 '+r.days+' 天 · 接收 '+volume(r.down)+' · 发送 '+volume(r.up)+
       (r.sent?' · 平均 '+(r.received?Math.round(r.average)+' ms':'—')+' · 丢包 '+Math.round(100*(1-r.received/r.sent))+'%':' · 暂无探测')
     return row
   }))
   input('resourceState').textContent=current.migrationError?'旧历史未能迁移，原文件已保留。':current.failed?'历史记录无法写入，请检查本机磁盘和权限。':
     (current.slow?'已降低后台频率':'正常频率')+' · '+({free:'非计费网络',metered:'按流量计费',unknown:'网络费用未知'}[current.cost]||'等待网络信息')
   const dns=current.dns
   input('dnsCheckState').textContent=dns?'最近检查 '+new Date(dns.time).toLocaleTimeString()+' · '+(dns.code==='ok'?'匹配':'请在本机详情核对 DNS'):'连接或引擎报告异常时核对本机私网域名。系统 DNS 配置异常时，查询可能离开私网。'
   const changed=meta&&lastRevision!==undefined&&lastRevision!==meta.revision
   lastRevision=meta?.revision
   return changed
 }
 function summary(n){
   const past=current.past
   const label=input('qualityHistory')
   label.hidden=!n||!past||past.id!==n.nodeId
   if(label.hidden)return
   const avg=past.received?Math.round(past.average)+' ms':'—'
   label.textContent='本地历史 · 近 '+current.retention+' 小时 · '+(past.count?
     past.count+' 轮 · 平均 '+avg+' · 丢包 '+Math.round(100*(1-past.received/(3*past.count)))+'% · 最近 '+new Date(past.time).toLocaleString():'暂无测量')
 }
 return {saved:()=>current,setup,dependencies,sample,context,summary,smart:id=>current.agent&&current.smart&&(input("targets").value==="all"||shortcuts.pins().includes(id))}
})()

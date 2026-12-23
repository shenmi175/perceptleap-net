// Settings are preferences. Never change network membership through a category reset.
const settingsView=(()=>{
 const aliases={
   startup:'开机 自启 启动项',silentStart:'静默',keepTray:'关闭窗口 托盘',globalSearch:'快捷键 热键',theme:'主题 暗黑 明亮 深色 浅色',
   externalBrowser:'登录 浏览器 认证',dns:'域名解析',autoDNS:'域名检查',autoRecover:'重连 恢复',history:'存储 数据',retention:'保留时间',
   interval:'频率',batterySaver:'节能',meteredSaver:'节流',autoCheck:'自动更新',scheduledInstall:'维护时段',
   setPrimary:'主设备 配对',account:'账号 登录',checkSessions:'会话 可信设备',eraseHistory:'清理空间',checkUpdates:'版本 升级',
   diagnose:'诊断',exportReport:'日志',eventFilter:'事件 日志',uninstall:'卸载',miniOpen:'托盘'
 }
 const parent={silentStart:'startup',targets:'smart',interval:'smart',retention:'history',autoDownload:'autoCheck',scheduledInstall:'autoDownload',installHour:'scheduledInstall'}
 let controls=[],prefs
 function find(q){
   if(!q)return []
   return controls.filter(c=>(c.title+' '+(aliases[c.node.id]||'')).toLowerCase().includes(q)).map(c=>['设置 · '+c.title,()=>{
     section(c.page);page('settings')
     let n=c.node
     while(parent[n.id]&&n.closest('label').hidden)n=$('#'+parent[n.id])
     if(n!==c.node)notify('请先开启「'+n.closest('label').querySelector('span').firstChild.textContent+'」')
     const row=n.closest('label')||n.parentElement
     row.scrollIntoView({block:'center'})
     if(n.disabled)row.tabIndex=-1
     ;(n.disabled?row:n).focus({preventScroll:true})
   }])
 }
 function site(config){
   const summary=$('#siteSummary')
   summary.hidden=false
   for(const [key,name,value] of [['host','组网服务器',config.host],['identity','身份服务',config.issuer],['pin','公钥指纹 · SHA-256',config.fingerprint]]){
     if(!value)continue
     const row=el('div'),label=el('span',name)
     label.append(el('small',value))
     const b=button('复制',async()=>{
       const r=await network.call('copySite',key)
       notify(r.ok?'已复制'+name:'复制失败')
     })
     b.setAttribute('aria-label','复制'+name)
     row.append(label,b)
     if(key==='pin'){
       const details=el('details')
       details.append(el('summary','查看公钥指纹'),row)
       summary.append(details)
     }else summary.append(row)
   }
 }
 function events(rows){
   const type=$('#eventFilter').value
   const test={problem:/异常|超时|失败|无应答|不可用|断开|错误|受限|不通|未响应/,path:/ → /,device:/节点 |设备/}[type]
   const filtered=test?rows.filter(r=>test.test(r.event)):rows
   $('#eventSummary').textContent='最近事件 · '+filtered.length+' 组'
   return filtered
 }
 const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
 function status(m,s){
   const on=m.agent&&!m.unavailable,active=on&&m.live&&!m.paused
   const storage=m.storage,bar=$('#diskMeter')
   const volume=x=>(x/1048576).toFixed(2)+' MiB'
   bar.hidden=!storage
   if(storage){bar.max=storage.limit;bar.value=storage.used}
   else bar.removeAttribute('value')
   $('#diskSize').textContent=storage?'已用 '+volume(storage.used):'用量暂不可用'
   $('#diskInfo').textContent=storage?'数据库文件 '+volume(storage.allocated)+' · 空闲页可复用，包含设置和索引。':'等待后台服务报告'
   const sync=m.sync||{}
   $('#syncStatus').textContent=!$('#autoRefresh').checked?'已关闭':!s.self?.nodeId?'等待设备接入':sync.state==='ok'?'上次同步 '+time(sync.at):sync.state==='login'?'需要账号会话':sync.state==='failed'?'同步失败，将自动重试':'等待首次同步'
   const standby=!on?'等待后台服务':m.paused?'已暂停':!m.live?'等待连接':''
   const rec=m.service
   const repair=m.diagnosis?.phase
   $('#repairStatus').textContent=(!$('#autoRecover').checked?'已关闭':!on?'服务不可用':m.paused?'已暂停':repair==='repairing'?'修复中':rec?.lastRecovery?'最近请求 '+time(rec.lastRecovery):m.live?'已启用':'等待连接')+' · '
   const d=m.dns
   const dnsState=!$('#autoDNS').checked?'已关闭':standby||(!s.dnsEnabled?'等待启用私网 DNS':m.resolving?'检查中':m.nextDNS>Date.now()?'计划 '+time(m.nextDNS):'等待检查')
   $('#dnsCheckState').textContent=dnsState+(d?' · 上次 '+time(d.time)+' '+({ipv4:'IPv4 可用',ipv6:'IPv6 可用',ok:'匹配',disabled:'未启用'}[d.code]||'请查看网络概览'):'')+'。'
   const p=m.policy
   $('#historyState').textContent= !p?'正在确认后台记录状态。':p.History!==$('#history').checked?'等待同步，后台当前'+(p.History?'仍在记录。':'未记录。'):p.History?'正在保存，超期记录会自动清理。':'已停止写入，已有记录按期限清理。'
   if(p){
     const period=sec=>(m.slow?Math.max(300,sec*3):sec)/60+' 分钟'
     const freq=p.Interval==='auto'?'收藏 '+period(60)+(p.Targets==='all'?'，其他 '+period(300):''):period(Number(p.Interval))
     $('#smartHint').textContent=!p.Smart?'仅按需检测':!active?standby:'后台间隔 · '+freq
     if(m.slow&&!m.failed&&!m.migrationError)$('#resourceState').textContent='已降低监测频率 · '+[m.battery&&p.BatterySaver&&'电池供电',p.MeteredSaver&&m.cost!=='free'&&(m.cost==='metered'?'计费网络':'网络费用未知')].filter(Boolean).join('、')
   }
   $('#eraseHistory').disabled=!s.self?.nodeId||!on
 }
 async function action(op,key){
   const r=await network.call(op,key).catch(()=>({error:'操作失败，请稍后重试'}))
   if(r.cancel)return
   if(!r.ok)return notify(r.error||'未完成操作')
   if(r.patch){
     for(const [id,v] of Object.entries(r.patch)){
       const node=$('#'+id)
       node[node.type==='checkbox'?'checked':'value']=prefs[id]=v
     }
     if(key==='general'){
       document.documentElement.dataset.theme=prefs.theme
       $('#filter').value=prefs.offline?'all':'online'
     }
     automation.dependencies();diagnostics()
   }else{
     $('#diskBreakdown').open=false
     overview.clearHistory()
     data.events=[];diagnostics()
   }
   await refresh()
   notify(r.pending?'偏好已保存，等待后台服务同步':r.patch?'已恢复此分类默认设置':'已清除本机监测历史')
 }
 function init(config){
   prefs=config
   $('#diskBreakdown').ontoggle=async e=>{
     const items=$('#diskItems')
     items.replaceChildren()
     if(!e.target.open)return
     items.textContent='正在统计…'
     const r=await network.call('storageDetails').catch(()=>null)
     if(!r?.sizes){items.textContent='无法读取，请检查后台服务后重试。';return}
     const labels={flow:'流量与索引',samples:'探测记录',spans:'在线时段',events:'网络事件',stats:'统计汇总',other:'设置与数据库结构'}
     items.replaceChildren(...Object.entries(labels).map(([key,name])=>{
       const row=el('div')
       row.append(el('span',name),el('span',((r.sizes[key]||0)/1024).toLocaleString()+' KiB'))
       return row
     }))
   }
   $('#eventFilter').onchange=diagnostics
   $('#retryService').onclick=async()=>{
     await network.call('linkRestored')
     await refresh()
   }
   $('#eraseHistory').onclick=()=>action('clearHistory')
   if(!prefs.configured)return
   for(const k of ['general','network','identity','automation','app']){
     const head=$('#'+k+' h2')
     const reset=button('恢复默认…',()=>action('resetSettings',k),'link resetSettings')
     reset.setAttribute('aria-label','恢复'+head.textContent+'默认设置')
     head.append(reset)
   }
   for(const node of document.querySelectorAll('.category input[role=switch],.category select[id],.category button[id]')){
     if(!node.closest('.category')||node.closest('#setup')||node.closest('#backupPanel')||node.id==='unattended'&&!prefs.windows)continue
     const label=node.closest('label')?.querySelector('span')
     if(!label&&!aliases[node.id])continue
     const title=label?.firstChild.textContent||(node.tagName==='SELECT'?'事件记录':node.textContent)
     controls.push({node,title,page:node.closest('.category').id})
   }
 }
 return {init,events,site,status,find,parent}
})()

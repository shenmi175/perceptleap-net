// Settings are preferences. Never change network membership through a category reset.
const settingsView=(()=>{
 const aliases=L.table(()=>({
   language:L('language.search'),
   startup:L('search.startup'),silentStart:L('search.silent'),keepTray:L('search.close'),globalSearch:L('search.shortcut'),theme:L('search.theme'),
   externalBrowser:L('search.browser'),dns:L('search.dns'),autoDNS:L('search.dnsCheck'),autoRecover:L('search.recover'),history:L('search.store'),retention:L('search.retention'),
   interval:L('backup.frequency'),batterySaver:L('search.battery'),meteredSaver:L('search.metered'),autoCheck:L('updates.auto'),scheduledInstall:L('search.maintenance'),
   setPrimary:L('search.primary'),account:L('search.signIn'),checkSessions:L('search.sessions'),eraseHistory:L('search.clean'),checkUpdates:L('search.update'),
   diagnose:L('search.diagnose'),exportReport:L('search.logs'),eventFilter:L('search.events'),uninstall:L('uninstall.action'),miniOpen:L('search.tray')
 }))
 const parent={silentStart:'startup',targets:'smart',interval:'smart',retention:'history',autoDownload:'autoCheck',scheduledInstall:'autoDownload',installHour:'scheduledInstall'}
 let controls=[],prefs
 function find(q){
   if(!q)return []
   return controls.filter(c=>(c.title+' '+(aliases[c.node.id]||'')).toLowerCase().includes(q)).map(c=>[L('search.setting',{title:c.title}),()=>{
     section(c.page);page('settings')
     let n=c.node
     while(parent[n.id]&&n.closest('label').hidden)n=$('#'+parent[n.id])
     if(n!==c.node)notify(L('search.enable',{setting:n.closest('label').querySelector('span').firstChild.textContent}))
     const row=n.closest('label')||n.parentElement
     row.scrollIntoView({block:'center'})
     if(n.disabled)row.tabIndex=-1
     ;(n.disabled?row:n).focus({preventScroll:true})
   }])
 }
 function site(config){
   const summary=$('#siteSummary')
   summary.replaceChildren()
   summary.hidden=false
   for(const [key,name,value] of [['host',L('settings.site'),config.host],['identity',L('settings.identity'),config.issuer],['pin',L('setup.fingerprint'),config.fingerprint]]){
     if(!value)continue
     const row=el('div'),label=el('span',name)
     label.append(el('small',value))
     const b=button(L('common.copy'),async()=>{
       const r=await network.call('copySite',key)
       notify(r.ok?L('settings.copied',{name}):L('settings.copyFailed'))
     })
     b.setAttribute('aria-label',L('settings.copy',{name}))
     row.append(label,b)
     if(key==='pin'){
       const details=el('details')
       details.append(el('summary',L('settings.showFingerprint')),row)
       summary.append(details)
     }else summary.append(row)
   }
 }
 function events(rows){
   const type=$('#eventFilter').value
   const filtered=rows.filter(row=>matchesEvent(row,type))
   $('#eventSummary').textContent=L('settings.recent',{count:filtered.length})
   return filtered
 }
 const time=t=>new Date(t).toLocaleTimeString(L.locale,{hour12:false})
 function status(m,s){
   const on=m.agent&&!m.unavailable,active=on&&m.live&&!m.paused
   const storage=m.storage,bar=$('#diskMeter')
   const volume=x=>L.fixed(x/1048576,2)+' MiB'
   bar.hidden=!storage
   if(storage){bar.max=storage.limit;bar.value=storage.used}
   else bar.removeAttribute('value')
   $('#diskSize').textContent=storage?L('settings.usage',{size:volume(storage.used)}):L('settings.unavailable')
   $('#diskInfo').textContent=storage?L('settings.database',{size:volume(storage.allocated)}):L('settings.waitingStats')
   const sync=m.sync||{}
   $('#syncStatus').textContent=!$('#autoRefresh').checked?L('common.off'):!s.self?.nodeId?L('settings.waitingDevice'):sync.state==='ok'?L('health.syncedAt',{time:time(sync.at)}):sync.state==='login'?L('settings.sessionRequired'):sync.state==='failed'?L('settings.failedSync'):L('settings.firstSync')
   const standby=!on?L('settings.waiting'):m.paused?L('settings.paused'):!m.live?L('settings.waitingConnection'):''
   const rec=m.service
   const repair=m.diagnosis?.phase
   $('#repairStatus').textContent=(!$('#autoRecover').checked?L('common.off'):!on?L('settings.noService'):m.paused?L('settings.paused'):m.diagnosis?.issue?.action==='preserve'?L('health.preserve'):repair==='repairing'?L('settings.repairing'):rec?.lastRecovery?L('settings.lastAttempt',{time:time(rec.lastRecovery)}):m.live?L('common.enabled'):L('settings.waitingConnection'))+' · '
   const d=m.dns
   const dnsState=!$('#autoDNS').checked?L('common.off'):standby||(!s.dnsEnabled?L('settings.waitingDns'):m.resolving?L('common.checkingState'):m.nextDNS>Date.now()?L('settings.scheduled',{time:time(m.nextDNS)}):L('settings.waitCheck'))
   $('#dnsCheckState').textContent=dnsState+(d?L('settings.lastResult',{time:time(d.time),status:{ipv4:L('health.ipv4'),ipv6:L('health.ipv6'),ok:L('diagnostics.matched'),disabled:L('diagnostics.disabled')}[d.code]||L('settings.seeOverview')}):'')
   const p=m.policy
   $('#historyState').textContent= !p?L('settings.verifying'):p.History!==$('#history').checked?L('settings.pendingHistory',{state:p.History?L('settings.recording'):L('settings.notRecording')}):p.History?L('settings.savingHistory'):L('settings.stoppedHistory')
   if(p){
     const period=sec=>L('common.minutes',{count:(m.slow?Math.max(300,sec*3):sec)/60})
     const freq=p.Interval==='auto'?L('settings.favoriteInterval',{interval:period(60),others:p.Targets==='all'?L('settings.otherInterval',{interval:period(300)}):''}):period(Number(p.Interval))
     $('#smartHint').textContent=!p.Smart?L('settings.onDemand'):!active?standby:L('settings.backgroundInterval',{frequency:freq})
     if(m.slow&&!m.failed&&!m.migrationError)$('#resourceState').textContent=L('settings.slower',{reason:L.list([m.battery&&p.BatterySaver&&L('settings.onBattery'),p.MeteredSaver&&m.cost!=='free'&&(m.cost==='metered'?L('settings.meteredNetwork'):L('monitor.unknown'))].filter(Boolean))})
   }
   $('#eraseHistory').disabled=!s.self?.nodeId||!on
 }
 async function action(op,key){
   const r=await network.call(op,key).catch(()=>({error:L('settings.actionFailed')}))
   if(r.cancel)return
   if(!r.ok)return notify(r.error||L('settings.incomplete'))
   if(r.patch){
     for(const [id,v] of Object.entries(r.patch)){
       const node=$('#'+id)
       node[node.type==='checkbox'?'checked':'value']=prefs[id]=v
     }
     if(key==='general'){
       document.documentElement.dataset.theme=prefs.theme
       L.use(r.locale)
       $('#filter').value=prefs.offline?'all':'online'
     }
     automation.dependencies();diagnostics()
   }else{
     $('#diskBreakdown').open=false
     overview.clearHistory()
     data.events=[];diagnostics()
   }
   await refresh()
   notify(r.pending?L('common.pendingSync'):r.patch?L('settings.restored'):L('settings.cleared'))
 }
 function init(config){
   prefs=config
   $('#diskBreakdown').ontoggle=async e=>{
     const items=$('#diskItems')
     items.replaceChildren()
     if(!e.target.open)return
     items.textContent=L('settings.calculating')
     const r=await network.call('storageDetails').catch(()=>null)
     if(!r?.sizes){items.textContent=L('settings.readError');return}
     const labels={flow:L('settings.flow'),samples:L('settings.probes'),spans:L('settings.spans'),events:L('settings.events'),stats:L('settings.stats'),other:L('settings.schema')}
     items.replaceChildren(...Object.entries(labels).map(([key,name])=>{
       const row=el('div')
       row.append(el('span',name),el('span',((r.sizes[key]||0)/1024).toLocaleString(L.locale)+' KiB'))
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
     const reset=button(L('settings.restore'),()=>action('resetSettings',k),'link resetSettings')
     reset.setAttribute('aria-label',L('settings.restoreLabel',{section:head.textContent}))
     head.append(reset)
   }
   index()
 }
 function relabel(){
   if(!prefs.configured)return
   const expanded=$('#siteSummary details')?.open
   site(prefs)
   if(expanded&&$('#siteSummary details'))$('#siteSummary details').open=true
   if($('#diskBreakdown').open)$('#diskBreakdown').ontoggle({target:$('#diskBreakdown')})
   $('#serverHeading').textContent=L('common.server')
   for(const reset of document.querySelectorAll('button.resetSettings')){
     reset.textContent=L('settings.restore')
     reset.setAttribute('aria-label',L('settings.restoreLabel',{section:reset.parentElement.firstChild.textContent}))
   }
   index()
 }
 function index(){
   controls=[]
   for(const node of document.querySelectorAll('.category input[role=switch],.category select[id],.category button[id]')){
     if(!node.closest('.category')||node.closest('#setup')||node.closest('#backupPanel')||node.id==='unattended'&&!prefs.windows)continue
     const label=node.closest('label')?.querySelector('span')
     if(!label&&!aliases[node.id])continue
     const title=label?.firstChild.textContent||(node.tagName==='SELECT'?L('settings.log'):node.textContent)
     controls.push({node,title,page:node.closest('.category').id})
   }
 }
 return {init,events,site,status,find,parent,relabel}
})()

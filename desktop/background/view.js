const automation=(()=>{
 const fields=['silentStart','autoRecover','smart','targets','interval','history','retention','autoDNS',
   'batterySaver','meteredSaver','autoCheck','autoDownload','scheduledInstall','installHour']
 let last='',current={},lastRevision,configured=false
 const input=k=>document.getElementById(k)
 const checked=k=>input(k).checked
 function dependencies(){
   for(const [key,parent] of Object.entries(settingsView.parent)){
     const control=input(parent)
     input(key).closest('label').hidden=!control.checked||control.closest('label').hidden
   }
   input('updatePolicy').textContent=!checked('autoCheck')&&checked('autoDownload')?L('monitor.resumeDownload',{reminder:checked('scheduledInstall')?L('monitor.reminders'):''}):checked('autoCheck')&&!checked('autoDownload')&&checked('scheduledInstall')?L('monitor.resumeReminder'):''
   input('smartHint').textContent=checked('smart')?L('monitor.quality'):L('monitor.passive')
 }
 function message(msg){
   if(!msg)return
   if(msg.code&&L.has('events.'+msg.code))L.show(input('updateResult'),'events.'+msg.code,{version:msg.version})
   else input('updateResult').textContent=msg.message
   input('updateActions').hidden=!msg.available
   L.show(input('installUpdate'),msg.ready?'updates.installVerified':'updates.install')
   input('stopCheck').hidden=!msg.busy
   L.show(input('stopCheck'),msg.busy?'common.cancel':'updates.stop')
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
     prefs[key]=control[attr]
     control.onchange=async()=>{
       control.disabled=true
       const r=await network.call('setting',{key,enabled:control[attr]}).catch(()=>({error:L('common.saveFailed')}))
       control.disabled=false
       if(r.error){control[attr]=prefs[key];notify(r.error)}
       else{
         prefs[key]=control[attr]
         if(r.pending)notify(L('common.pendingSync'))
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
   const value={dashboard:view==='overview',...(view==='overview'?overview.selection():{}),owner:data.self.nodeId,site:data.siteId,pins:shortcuts.pins(),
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
   const serviceLabel=current.unavailable?L('monitor.unavailable'):current.agent?(current.paused?L('monitor.paused'):L('monitor.ready')):L('monitor.waiting')
   if(input('agentState').textContent!==serviceLabel)input('agentState').textContent=serviceLabel
   input('historyStats').hidden=!current.stats
   const volume=v=>L.fixed(v/1048576,2)+' MiB'
   input('statsRows').replaceChildren(...(current.stats||[]).map(r=>{
     const row=document.createElement('p')
     row.textContent=L('monitor.totals',{count:r.days,received:volume(r.down),sent:volume(r.up),quality:r.sent?L('monitor.summary',{average:r.received?Math.round(r.average)+' ms':'—',loss:Math.round(100*(1-r.received/r.sent))}):L('monitor.noChecks')})
     return row
   }))
   input('resourceState').textContent=current.migrationError?L('monitor.migration'):current.failed?L('monitor.diskError'):
     (current.slow?L('monitor.reduced'):L('monitor.normal'))+' · '+({free:L('monitor.unmetered'),metered:L('monitor.metered'),unknown:L('monitor.unknown')}[current.cost]||L('monitor.pending'))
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
   label.textContent=L('monitor.localHistory',{count:current.retention,summary:past.count?
     L('monitor.rounds',{count:past.count,average:avg,loss:Math.round(100*(1-past.received/(3*past.count))),time:new Date(past.time).toLocaleString(L.locale)}):L('monitor.empty')})
 }
 return {saved:()=>current,setup,dependencies,sample,context,summary,smart:id=>current.agent&&current.smart&&(input("targets").value==="all"||shortcuts.pins().includes(id))}
})()

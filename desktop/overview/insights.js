// Charts consume observed intervals. Unobserved time keeps the background color.
const insights=(()=>{
 let state={}
 const time=t=>new Date(t).toLocaleTimeString(L.locale,{hour12:false})
 const size=n=>L.fixed(n/1048576,2)+' MiB'
 const pct=n=>Math.max(0,Math.min(100,n*100))+'%'
 const duration=ms=>ms<60000?L('common.underMinute'):L('common.minutes',{count:Math.floor(ms/60000)})
 function status(meta){
   state=meta
   const service=meta.service
   const facts=$('#serviceFacts')
   if(!service){facts.textContent=meta.unavailable?L('overview.retrying'):L('monitor.waiting');return}
   facts.replaceChildren(...[
     [L('overview.background'),L('overview.uptime',{version:'v'+meta.agent,duration:duration(Date.now()-service.started)})],
     [L('overview.sampled'),time(service.sample)],[L('overview.repairs'),L('overview.attempts',{count:service.recoveries,last:service.lastRecovery?L('overview.latest',{time:time(service.lastRecovery)}):''})],
     [L('overview.database'),size(service.bytes)+' / 64 MiB']
   ].map(([name,val])=>{const line=el('div');line.append(el('span',name),el('strong',val));return line}))
 }
 function events(){
   const list=$('#recentEvents'),now=Date.now()
   const rows=groupedEvents(data.events||[]).slice(0,4)
   list.replaceChildren(...rows.map(r=>{
     const item=el('li')
     item.append(el('time',now-r.at>86400000?new Date(r.at).toLocaleDateString(L.locale):time(r.at)),el('span',r.event))
     return item
   }))
   $('.qualityGrid').hidden=!rows.length
 }
 $('#allEvents').onclick=()=>{section('support');page('settings');$('#eventFilter').value='all';diagnostics();$('#events').scrollIntoView({block:'nearest'})}
 $('#layoutToggle').onclick=e=>{
   const map=$('#branches').classList.toggle('map')
   $('.route-key').hidden=!map
   L.show(e.currentTarget,map?'overview.list':'overview.topology')
   e.currentTarget.setAttribute('aria-pressed',String(map))
 }
 const selector=$('#availabilityNode')
 let listKey=''
 selector.onchange=()=>{const target=$('#qualityTarget');target.value=selector.value;target.onchange()}
 function availability(n,nodes){
   const list=nodes.filter(v=>v.nodeId)
   const key=JSON.stringify([n?.nodeId,data.siteId,data.self?.nodeId,list.map(v=>[v.nodeId,v.name])])
   if(key!==listKey){
     const old=n?.nodeId||selector.value
     selector.replaceChildren(...list.map(v=>new Option(v.name,v.nodeId)))
     if(list.some(v=>v.nodeId===old))selector.value=old
     listKey=key
     queueMicrotask(automation.context)
   }
   const history=state.availability
   const box=$('#availability')
   box.hidden=!state.retention||!list.length
   if(box.hidden)return
   if(!history||state.historyTarget!==selector.value){
     $('#spans').replaceChildren()
     $('#spanText').textContent=L('overview.loadingHistory')
     return
   }
   const {end}=history
   const start=end-Number($('#period [aria-pressed=true]').dataset.minutes)*60000
   $('#availability .line small').textContent=$('#period [aria-pressed=true]').textContent
   let online=0,observed=0
   $('#spans').replaceChildren(...(history.intervals||[]).filter(x=>x.End>=start).map(interval=>{
     const x={...interval,Start:Math.max(start,interval.Start)}
     observed+=x.End-x.Start
     if(x.Online)online+=x.End-x.Start
     const bar=el('span')
     bar.className=x.Online?'observed':'away'
     bar.style.left=pct((x.Start-start)/(end-start))
     bar.style.width=pct((x.End-x.Start)/(end-start))
     bar.title=time(x.Start)+' – '+time(x.End)+(x.Online?L('overview.onlineSuffix'):L('overview.offlineSuffix'))
     return bar
   }))
   $('#spanText').textContent=observed?L('overview.availability',{duration:duration(observed),percent:L.fixed(100*online/observed,1)}):L('overview.waitingHistory')
 }
 return {status,events,availability,state:()=>state}
})()

// Charts consume observed intervals. Unobserved time keeps the background color.
const insights=(()=>{
 let state={}
 const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
 const size=n=>(n/1048576).toFixed(2)+' MiB'
 const pct=n=>Math.max(0,Math.min(100,n*100))+'%'
 const duration=ms=>ms<60000?'不足 1 分钟':Math.floor(ms/60000)+' 分钟'
 function status(meta){
   state=meta
   const service=meta.service
   const facts=$('#serviceFacts')
   if(!service){facts.textContent=meta.unavailable?'后台服务不可用，正在重试':'等待服务状态';return}
   facts.replaceChildren(...[
     ['后台服务','v'+meta.agent+' · 已运行 '+duration(Date.now()-service.started)],
     ['最近采集',time(service.sample)],['本次启动后请求恢复',service.recoveries+' 次'+(service.lastRecovery?' · 最近 '+time(service.lastRecovery):'')],
     ['数据库文件',size(service.bytes)+' / 64 MiB']
   ].map(([name,val])=>{const line=el('div');line.append(el('span',name),el('strong',val));return line}))
 }
 function events(){
   const list=$('#recentEvents'),now=Date.now()
   const rows=groupedEvents(data.events||[]).slice(0,4)
   list.replaceChildren(...rows.map(r=>{
     const item=el('li')
     item.append(el('time',now-r.at>86400000?new Date(r.at).toLocaleDateString():time(r.at)),el('span',r.event))
     return item
   }))
   $('.qualityGrid').hidden=!rows.length
 }
 $('#allEvents').onclick=()=>{section('support');page('settings');$('#eventFilter').value='all';diagnostics();$('#events').scrollIntoView({block:'nearest'})}
 $('#layoutToggle').onclick=e=>{
   const map=$('#branches').classList.toggle('map')
   $('.route-key').hidden=!map
   e.currentTarget.textContent=map?'列表':'节点图'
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
     $('#spanText').textContent='正在读取在线记录…'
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
     bar.title=time(x.Start)+' – '+time(x.End)+(x.Online?' 在线':' 离线')
     return bar
   }))
   $('#spanText').textContent=observed?'已观察 '+duration(observed)+' · 在线占比 '+(100*online/observed).toFixed(1)+'% · 斜纹为离线，空白未采集':'等待在线记录'
 }
 return {status,events,availability,state:()=>state}
})()

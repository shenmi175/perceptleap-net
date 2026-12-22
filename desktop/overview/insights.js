// Charts consume observed intervals. Unobserved time keeps the background color.
const insights=(()=>{
 let state={},selectedTime
 const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
 const size=n=>(n/1048576).toFixed(2)+' MiB'
 const pct=n=>Math.max(0,Math.min(100,n*100))+'%'
 const duration=ms=>ms<60000?'不足 1 分钟':Math.floor(ms/60000)+' 分钟'
 const health={expired:'授权已过期',stopped:'已断开',recovering:'等待网络恢复',dns:'DNS 需检查',warning:'网络有提示',degraded:'部分链路异常',connected:'网络正常'}
 function status(meta){
   state=meta
   const service=meta.service
   const badge=$('#healthBadge')
   const message=meta.unavailable?'监测服务不可用':health[meta.health]||''
   if(badge.textContent!==message)badge.textContent=message
   badge.dataset.ok=meta.health==='connected'
   const facts=$('#serviceFacts')
   if(!service){facts.textContent=meta.unavailable?'后台服务不可用，正在重试':'等待服务状态';return}
   facts.replaceChildren(...[
     ['后台服务','v'+meta.agent+' · 已运行 '+duration(Date.now()-service.started)],
     ['最近采集',time(service.sample)],['本次启动后请求恢复',service.recoveries+' 次'+(service.lastRecovery?' · 最近 '+time(service.lastRecovery):'')],
     ['本地数据库',size(service.bytes)+' / 15.63 MiB']
   ].map(([name,val])=>{const line=el('div');line.append(el('span',name),el('strong',val));return line}))
 }
 function events(){
   const list=$('#recentEvents'),now=Date.now()
   const rows=(data.events||[]).slice(0,4)
   list.replaceChildren(...rows.map(r=>{
     const item=el('li')
     item.append(el('time',now-r.at>86400000?new Date(r.at).toLocaleDateString():time(r.at)),el('span',r.event))
     return item
   }))
   if(!rows.length)list.append(el('li','暂无网络事件'))
 }
 $('#allEvents').onclick=()=>{section('support');page('settings');$('#events').scrollIntoView({block:'nearest'})}
 $('#layoutToggle').onclick=e=>{
   const map=$('#branches').classList.toggle('map')
   e.currentTarget.textContent=map?'列表':'节点图'
   e.currentTarget.setAttribute('aria-pressed',String(map))
 }
 const selector=$('#availabilityNode')
 let listKey=''
 selector.onchange=()=>{automation.context();overview.draw()}
 function distribution(nodes){
   const active=nodes.filter(n=>n.online)
   const labels=[],bar=$('#distribution')
   bar.replaceChildren()
   for(const [type,title] of [['direct','直连'],['relay','中继'],['unknown','待确认']]){
     const count=active.filter(n=>(n.path||'unknown')===type).length
     if(!count)continue
     const span=el('span',null,type)
     span.style.flex=String(count)
     labels.push(title+' '+count)
     bar.append(span)
   }
   bar.hidden=!active.length
   bar.setAttribute('aria-label',labels.join('，')||'无在线设备')
   $('#pathSummary').textContent=labels.join(' · ')
 }
 function availability(n,nodes){
   const list=nodes.filter(v=>v.nodeId)
   const key=JSON.stringify([data.siteId,data.self?.nodeId,list.map(v=>[v.nodeId,v.name])])
   if(key!==listKey){
     const old=selector.value
     selector.replaceChildren(...list.map(v=>new Option(v.name,v.nodeId)))
     if(list.some(v=>v.nodeId===old))selector.value=old
     listKey=key
     queueMicrotask(automation.context)
   }
   distribution(nodes)
   const history=state.availability
   const box=$('#availability')
   box.hidden=!state.retention||!list.length
   if(box.hidden)return
   if(!history||state.historyTarget!==selector.value){
     $('#spans').replaceChildren()
     $('#spanText').textContent='正在读取在线记录…'
     return
   }
   const {start,end,observed,online}=history
   $('#spans').replaceChildren(...(history.intervals||[]).map(x=>{
     const bar=el('span')
     bar.className=x.Online?'observed':'away'
     bar.style.left=pct((x.Start-start)/(end-start))
     bar.style.width=pct((x.End-x.Start)/(end-start))
     bar.title=time(x.Start)+' – '+time(x.End)+(x.Online?' 在线':' 离线')
     return bar
   }))
   $('#spanText').textContent=observed?'已观察 '+duration(observed)+' · 在线占比 '+(100*online/observed).toFixed(1)+'% · 斜纹为离线，空白未采集':'等待在线记录'
 }
 const range=$('#qualityRange'),plot=$('#latencyPlot')
 range.onchange=()=>{selectedTime=null;overview.draw()}
 function trend(n,points){
   const past=state.target===n?.nodeId&&state.trends?.quality||[]
   range.options[1].disabled=!past.length
   if(!past.length)range.value='5'
   const full=range.value==='past'
   const rows=full?past:points
   $('#qualityChart').hidden=!n||(!points.length&&!past.length)
   if(!n)return
   const end=state.sampleAt||Date.now(),start=full?state.trends.since:end-300000
   const x=r=>Math.min(99,Math.max(0,100*(r.time-start)/(end-start)))
   const peak=Math.max(1,...rows.map(r=>r.ms||0))
   const loss=r=>Math.round(100*(1-r.received/r.sent))
   const label=r=>new Date(r.time).toLocaleString()+' · '+(r.ms==null?'无应答':Math.round(r.ms)+' ms')+' · 丢包 '+loss(r)+'%'
   const bars=(lossMode)=>rows.map(r=>{
     const b=el('span')
     b.style.left=x(r)+'%'
     b.style.height=lossMode?loss(r)+'%':pct((r.ms||0)/peak)
     b.title=label(r)
     if(!lossMode&&r.ms==null)b.className='failed'
     return b
   })
   $('#qualityBars').replaceChildren(...bars(false))
   $('#lossBars').replaceChildren(...bars(true))
   const output=$('#readQuality')
   const reset=()=>{selectedTime=null;output.textContent=rows.length?(full?state.retention+' 小时':'5 分钟')+' · 峰值 '+(rows.some(r=>r.ms!=null)?Math.round(Math.max(...rows.map(r=>r.ms||0)))+' ms':'—')+' · 下方标记丢包':'等待采样'}
   function inspect(r){if(!r)return reset();selectedTime=r.time;output.textContent=label(r)}
   plot.onpointermove=e=>{
     const pos=100*(e.clientX-plot.getBoundingClientRect().left)/plot.clientWidth
     inspect(rows.reduce((a,b)=>!a||Math.abs(x(b)-pos)<Math.abs(x(a)-pos)?b:a,null))
   }
   plot.onblur=plot.onpointerleave=reset
   plot.onkeydown=e=>{
     if(e.key==='Escape')reset()
     if(!['ArrowLeft','ArrowRight'].includes(e.key))return
     e.preventDefault()
     inspect(e.key==='ArrowLeft'?rows.findLast(r=>r.time<(selectedTime??Infinity))||rows[0]:rows.find(r=>r.time>(selectedTime??0))||rows.at(-1))
   }
   inspect(rows.find(r=>r.time===selectedTime))
 }
 function hourly(){
   const rows=state.trends?.traffic||[],max=Math.max(1,...rows.flatMap(r=>r.slice(1)))
   const end=state.sampleAt||Date.now()
   $('#series').replaceChildren(...rows.map(([t,rx,tx])=>{
     const pair=el('div',null,'hour')
     pair.style.left=pct(Math.floor((t-end)/3600000+24)/25)
     pair.title=new Date(t).toLocaleString()+' ↓ '+size(rx)+' ↑ '+size(tx)
     for(const v of [rx,tx]){
       const bar=el('span');bar.style.height=pct(v/max);pair.append(bar)
     }
     return pair
   }),el('small','24 小时前','start'),el('small','当前','end'))
   $('#plotHint').hidden=!!rows.length
   $('#plotHint').textContent=state.retention?'暂无流量记录':'开启本地历史后查看'
   const tip=$('#reading')
   tip.hidden=true
   return rows.map(([time,down,up])=>({time,down,up}))
 }
 return {status,events,availability,trend,hourly,state:()=>state}
})()

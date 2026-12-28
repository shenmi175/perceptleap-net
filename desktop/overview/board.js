// All timestamps are epoch milliseconds. Gaps must stay visible.
function networkBoard(format,clock){
 const colors=['var(--accent)','var(--blue)','var(--warning)']
 const $flow=$('#plot'),$delay=$('#latencyPlot')
 let cursor=null,snapshot,nearby=[]
 const ms=v=>v==null?'—':(v<1?'<1':Math.round(v))+' ms'
 const loss=p=>p?.sent?Math.round(100*(1-p.received/p.sent)):null
 const rateDots=dots=>(dots||[]).map(({T,D,U,On})=>({time:T,down:D<0?null:D,up:U<0?null:U,on:On}))
 const range=(v,min,max)=>Math.max(min,Math.min(max,v))
 function svg(series,start,end,gap,small=false){
   const graph=document.createElementNS('http://www.w3.org/2000/svg','svg')
   graph.setAttribute('viewBox','0 0 500 100')
   graph.setAttribute('preserveAspectRatio','none')
   graph.setAttribute('aria-hidden','true')
   const max=Math.max(1,...series.flatMap(s=>s.rows.map(r=>s.read(r)||0)))
   for(const {rows,read,color,dash} of series){
     let path='',prev
     for(const r of rows){
       const v=read(r)
       if(v==null||r.time<start||r.time>end){prev=null;continue}
       const x=500*(r.time-start)/(end-start),y=96-90*v/max
       path+=(!prev||r.time-prev>gap?'M':'L')+x.toFixed(2)+' '+y.toFixed(2)+'h0.1'
       prev=r.time
     }
     if(!path)continue
     const line=document.createElementNS(graph.namespaceURI,'path')
     line.setAttribute('d',path)
     line.style.cssText='fill:none;stroke:'+color+';stroke-width:'+(small?1.5:2)+';stroke-linecap:round;vector-effect:non-scaling-stroke'
     if(dash)line.setAttribute('stroke-dasharray','4 4')
     graph.append(line)
   }
   return graph
 }
 function spark(id){
   const {meta,end}=snapshot,mode=$('#sparkMode').value
   const line=meta.board?.lines?.[id]
   const quality=['ms','loss'].includes(mode)
   const rows=quality?snapshot.samples.get(id)||[]:rateDots(line?.dots)
   const read=({ms:r=>r.ms,loss,on:r=>r.on,rate:r=>r.down==null?null:r.down+r.up})[mode]
   const box=el('span',null,'spark')
   box.title=L('charts.sparkline',{metric:$('#sparkMode').selectedOptions[0].textContent})
   const graph=svg([{rows,read,color:mode==='loss'?'var(--warning)':'var(--accent)'}],end-300000,end,quality?90000:12000,true)
   if(graph.childElementCount)box.append(graph)
   else box.textContent='—'
   return box
 }
 function inspect(t){
   cursor=t
   if(!snapshot)return
   const {start,end,curves,gap,events}=snapshot
   const active=t!=null&&t>=start&&t<=end
   for(const node of [$flow,$delay]){
     node.classList.toggle('inspecting',active)
     if(active)node.style.setProperty('--cursor',100*(t-start)/(end-start)+'%')
   }
   const out=$('#crosshair')
   nearby=[]
   out.hidden=!active
   const near=(rows,max)=>rows.reduce((p,r)=>Math.abs(t-r.time)<=max&&(!p||Math.abs(t-r.time)<Math.abs(t-p.time))?r:p,null)
   if(!active){$('#readQuality').textContent=snapshot.note;$('#reading').textContent=snapshot.legend;return}
   const lines=[]
   for(const c of curves){
     const p=near(c.flow,gap/2),q=near(c.probes,Math.max(15000,gap/2))
     const status=p?.on==null?'':c.id?p.on?L('common.online'):L('common.offline'):L('charts.online',{count:p.on})
     lines.push([c.name,status,p?.down!=null?'↓ '+format(p.down)+' ↑ '+format(p.up):L('charts.noTraffic'),q?L('charts.point',{latency:ms(q.ms),loss:loss(q)}):L('charts.untested')].filter(Boolean).join('　'))
   }
   nearby=events.filter(e=>Math.abs(t-e.at)<=Math.min(150000,gap/2))
   const hit=groupedEvents(nearby)
   out.replaceChildren(el('strong',clock(t)),...lines.map(x=>el('div',x)),
     ...hit.slice(0,3).map(x=>el('div',clock(x.at)+'　'+snapshot.describe(x),'event-preview')))
   if(hit.length>3)out.append(el('small',L('charts.more',{count:hit.length-3})))
   $('#readQuality').textContent=L('charts.synchronized',{time:clock(t)})
   $('#reading').textContent=L('charts.synchronized',{time:clock(t)})
 }
 function expand(){
   if(!nearby.length)return
   const box=$('#eventHistory')
   box.querySelector('ol').replaceChildren(...nearby.map(x=>el('li',clock(x.at)+'　'+snapshot.describe(x))))
   box.showPopover()
 }
 for(const node of [$flow,$delay]){
   node.onclick=expand
   node.onpointermove=e=>{
     if(!snapshot)return
     const {start,end}=snapshot
     inspect(start+(end-start)*range((e.clientX-node.getBoundingClientRect().left)/node.clientWidth,0,1))
   }
   node.onpointerleave=node.onblur=()=>inspect(null)
   node.onkeydown=e=>{
     if(e.key==='Enter'){e.preventDefault();expand();return}
     if(e.key==='Escape')inspect(null)
     if(!snapshot||!['ArrowLeft','ArrowRight'].includes(e.key))return
     e.preventDefault()
     const times=snapshot.curves.flatMap(c=>(node===$flow?c.flow:c.probes).map(p=>p.time)).sort((a,b)=>a-b)
     inspect(e.key==='ArrowLeft'?times.findLast(x=>x<(cursor??Infinity))??times[0]:times.find(x=>x>(cursor??0))??times.at(-1))
   }
 }
 function render({nodes,ids,meta,minutes,history,connected,mode}){
   const end=meta.sampleAt||Date.now(),start=end-minutes*60000
   const gap=minutes<=5?12000:minutes<=360?65000:610000
   const board=meta.board||{},lines=board.lines||{}
   const passive=!connected&&data.state==='Running'&&meta.diagnosis?.issue?.code==='control'&&meta.traffic?.length&&Math.abs(Date.now()-end)<15000
   const counters=connected||passive
   const samples=new Map((meta.samples||[]).map(x=>[x.id,x.points||[]]))
   const records=groupedEvents(data.events||[])
   const events=(data.events||[]).filter(r=>r.at>=start&&r.at<=end)
   const names=new Map(nodes.map(n=>[n.nodeId,n.name]))
   const describe=r=>eventText(r,names.get(board.labels?.[r.params?.peer]))
   const curve=id=>{
     const l=lines[id],name=id?nodes.find(n=>n.nodeId===id)?.name:L('overview.network')
     const dots=rateDots(l?.dots)
     const flow=(!counters?[]:dots.length?dots:id?[]:history.points).filter(p=>p.time>=start)
     const probes=(!connected?[]:l?.probes?.length&&board.minutes===minutes?l.probes:id?samples.get(id)||[]:[...samples.values()].flat().sort((a,b)=>a.time-b.time)).filter(r=>r.time>=start)
     return {id,name,flow,probes}
   }
   const total=curve(''),curves=[total,...ids.map(curve)]
   const shown=ids.length?curves.slice(1):curves
   const live=history.points.at(-1)
   $('#rx').textContent=format(counters?live?.down:null)
   $('#tx').textContent=format(counters?live?.up:null)
   const peak=Math.max(0,...total.flow.map(r=>Math.max(r.down,r.up)))
   $('#trafficPeak').textContent=peak?L('charts.peak',{rate:format(peak)}):L('charts.both')
   const flow=[],delay=[]
   if(ids.length)flow.push({rows:total.flow,read:r=>r.down==null?null:r.down+r.up,color:'var(--off)'})
   shown.forEach((c,i)=>{
     flow.push({rows:c.flow,read:r=>r.down,color:colors[i]},{rows:c.flow,read:r=>r.up,color:ids.length?colors[i]:'var(--blue)',dash:true})
     delay.push({rows:c.probes,read:r=>r.ms,color:colors[i]})
   })
   const graph=svg(flow,start,end,gap)
   const historyOff=minutes>15&&meta.agent&&!meta.retention
   $('#series').replaceChildren(graph)
   const hint=$('#plotHint')
   hint.hidden=!!graph.childElementCount
   hint.textContent=counters?L('charts.waiting'):L('common.notConnected')
   const bars=$('#qualityBars'),latency=svg(delay,start,end,Math.max(gap,90000))
   bars.replaceChildren(latency)
   for(const [i,c] of shown.entries()){
    // Collapse markers sharing the same pixel, retaining the worst observed loss.
    const columns=new Map()
    for(const r of c.probes){
      const k=Math.round((r.time-start)*Math.max(120,bars.clientWidth)/(end-start))
      if(!columns.has(k)||loss(columns.get(k))<=loss(r))columns.set(k,r)
    }
    for(const r of columns.values()){
     const mark=el('span')
     mark.style.left=range(100*(r.time-start)/(end-start),0,99.5)+'%'
     mark.style.height=loss(r)?Math.max(4,loss(r)*.24)+'px':'2px'
     mark.style.background=loss(r)?'var(--danger)':colors[i]
     mark.title=L('charts.marker',{point:clock(r.time)+' '+c.name+' '+ms(r.ms),loss:loss(r)})
     bars.append(mark)
    }
   }
   for(const e of events){
     const tick=el('i',null,'event-tick')
     tick.style.left='clamp(4px, '+100*(e.at-start)/(end-start)+'%, calc(100% - 4px))'
     tick.title=clock(e.at)+' '+describe(e)
     tick.onclick=()=>inspect(e.at)
     $('#series').append(tick)
   }
   const id=ids[0],single=ids.length===1
   const q=single?lines[id]?.quality||meta.samples?.find(p=>p.id===id)?.quality:board.quality
   const active=connected&&q?.sent>0
   $('#qualityStats').hidden=!active
   $('#qualityLatency').textContent=ms(q?.median??q?.ms)
   $('#qualityLoss').textContent=L('charts.loss',{loss:L.number(Number(q?.loss||0),{maximumFractionDigits:1})})
   $('#jitter').textContent=L('charts.jitter',{latency:ms(q?.jitter)})
   $('#qualityPath').textContent=single?nodes.find(n=>n.nodeId===id)?.route||'':active?'P95 '+ms(q.p95):''
   $('#coverage').textContent=L('charts.qualityWindow',{scope:single?L('charts.node'): L('overview.network'),samples:!single&&q?L('charts.sampled',{count:q.count}):''})
   const empty=!shown.some(c=>c.probes.length)
   $('#qualityNote').hidden=!empty
   $('#qualityNote').textContent=mode||(passive?L('charts.paused'):!connected?L('common.notConnected'):single&&!nodes.find(n=>n.nodeId===id)?.online?L('services.deviceOffline'):L('charts.empty'))
   $('#monitorSettings').hidden=!empty||!!mode||!connected
   const legend=historyOff?L('charts.noHistory'):L('charts.legend',{period:$('#period [aria-pressed=true]').textContent,total:ids.length?L('charts.total'):''})
   const note=empty?'':L('charts.median',{mode:mode?mode+' · ':''})
   $('#qualityLatency').title=L('charts.medianHint')
   $('#jitter').title=L('charts.jitterHint')
   const last=total.flow.at(-1),first=total.flow.find(r=>r.on!=null&&r.time>=end-300000)
   const delta=first&&last?last.on-first.on:0
   const online=$('#metrics [data-kind=online]')
   online.title=L('charts.change',{change:first?(delta>0?'+':'')+delta:L('charts.pending')})
   online.dataset.delta=delta?(delta>0?'↑':'↓')+Math.abs(delta):''
   $('#trafficPeak').title=L('charts.peakHint')
   if(ids.length===1){
     const r=meta.rates?.[id]
     $('#trafficPeak').textContent=r?L('charts.rates',{down:format(r.down),up:format(r.up)}):L('charts.noRate')
   }
   snapshot={meta,end,start,curves,gap,events,samples,note,legend,describe}
   inspect(cursor)
   const recent=$('#recentEvents')
   ;[...recent.children].forEach((li,i)=>{
     const r=records[i]
     if(!r)return
     li.lastElementChild.textContent=describe(r)
     if(r.at<start||r.at>end)return
     li.tabIndex=0
     li.onclick=()=>{$flow.focus({preventScroll:true});inspect(r.at);$flow.scrollIntoView({block:'center'})}
     li.onkeydown=e=>{if(e.key==='Enter')li.click()}
   })
 }
 return {render,spark,reset:()=>{cursor=null;snapshot=null;nearby=[];$('#crosshair').hidden=true;$('#eventHistory').hidePopover()}}
}

const overview=(()=>{
 const history=trafficHistory(),filter=$('#pathFilter'),metrics=$('#metrics')
 const categories=[
   ['online','overview.online','devices'],['direct','common.direct','direct'],
   ['relay','common.relay','relay'],['offline','overview.offline','offline']
 ]
 const pageSize=5
 let pageIndex=0,minutes=5,stamp,scope,ids=[],testing=null
 const tests=new Map()
 const connected=()=>data.state==='Running'&&data.self?.online!==false&&!data.stale
 const mapped=()=>connected()?[...data.peers||[],...data.shared||[]].map(manager.merge):[]
 const matches=(n,key)=>key==='all'||(key==='issue'?problem(n):key==='pins'?shortcuts.pinned(n):false)||(key==='offline'?!n.online:n.online&&(key==='online'||key===(n.path||'unknown')))
 const clock=ms=>new Date(ms).toTimeString().slice(0,8)
 const format=v=>{
   if(v==null)return '—'
   const i=v>0?Math.min(3,Math.max(0,Math.floor(Math.log(v)/Math.log(1024)))):0
   return L.fixed(v/1024**i,i?1:0)+' '+['B','KB','MB','GB'][i]+'/s'
 }
 for(const [key,label,glyph] of categories){
   const b=button('',()=>{
     pageIndex=0
     filter.value=filter.value===key?'all':key
     draw()
     $('.paths').scrollIntoView({block:'nearest'})
   })
   b.dataset.kind=key
   const caption=el('span',L(label))
   L.onChange(()=>{caption.textContent=L(label)})
   b.append(icon(glyph),caption,el('strong','—'))
   metrics.append(b)
 }
 function sample(s,counters,meta){
   const id=s.state==='Running'&&s.self?.nodeId&&s.self.online!==false?JSON.stringify([s.siteId,s.self?.nodeId,s.account]):null
   if(id!==scope){reach.reset();leave();scope=id;tests.clear();ids=[];board.reset();testing=null;pageIndex=0;filter.value='all'}
   reach.sample(s)
   const valid=r=>!s.stale&&[...s.peers||[],...s.shared||[]].some(n=>n.online&&n.nodeId===r.nodeId&&n.ip===r.ip)
   if(testing&&!valid(testing))testing=null
   for(const [nodeId,t] of tests)if(!valid({nodeId,ip:t.ip}))tests.delete(nodeId)
   stamp=Date.now()
   if(meta?.agent)history.points.splice(0,history.points.length,...(meta.traffic||[]))
   else history.sample(id?s:{},counters,stamp)
   for(const {id,points} of meta?.samples||[]){
     const t=points.at(-1)
     if(!t||!valid({nodeId:id,ip:t.ip}))continue
     if(stamp-t.time<60000&&(!tests.has(id)||tests.get(id).time<t.time))tests.set(id,t)
   }
 }
 const board=networkBoard(format,clock)
 function problem(n){
   const q=insights.state().samples?.find(x=>x.id===n.nodeId)?.quality
   return n.online&&['slow','loss','unanswered'].includes(q?.state)
 }
 for(const b of $('#period').children)b.onclick=()=>{
   minutes=Number(b.dataset.minutes)
   for(const sibling of $('#period').children)sibling.setAttribute('aria-pressed',String(b===sibling))
   board.reset()
   if(view==='overview')draw()
 }
 $('#sparkMode').onchange=()=>draw()
 function openNode(n){
   page('home')
   if(n.nodeId!==data.self?.nodeId){
     $('#find').value=''
     if($('#order').value==='pins')$('#order').value='online'
     $('#filter').value=$('#scope').value='all'
     devices()
   }
   details(n)
 }
 function local(){
   const state=$('#overviewState'),self=data.self||{}
   state.textContent=$('#state').textContent
   state.className='badge '+$('#state').className
   const facts=$('#localFacts')
   facts.replaceChildren()
   for(const [label,value] of [[L('common.self'),self.name],[L('common.privateIp'),self.ip]]){
     const row=el('div')
     const text=el('strong',value||'—')
     text.title=text.textContent
     row.append(el('small',label),text)
     facts.append(row)
   }
   const action=$('#localAction')
   action.textContent=connected()?L('overview.localDetails'):L('overview.networkLink')
   action.onclick=()=>connected()?openNode(self):page('home')
 }
 const select=$('#qualityTarget'),toggle=$('#monitor')

 function choose(next){
   if(next.length>3){notify(L('overview.limit'));draw();return}
   if(next[0]!==monitor?.id||next.length!==1)leave()
   ids=next;board.reset();draw();automation.context()
 }
 select.onchange=()=>choose(select.value?[select.value]:[])
 $('#resetSeries').onclick=()=>choose([])
 let monitor=null,optionsKey=''
 function leave(){
   monitor=null
   queueMicrotask(automation.context)
 }
 document.addEventListener('visibilitychange',()=>{
   if(document.hidden)leave()
   else if(view==='overview')draw()
 })
 function quality(nodes){
   const available=nodes.filter(n=>n.nodeId)
   ids=ids.filter(id=>available.some(n=>n.nodeId===id))
   const key=L.locale+JSON.stringify(available.map(n=>[n.nodeId,n.name,n.ip]))
   if(key!==optionsKey){
     optionsKey=key
     select.replaceChildren(new Option(L('overview.select'),''),...available.map(n=>new Option(n.name+' · '+n.ip,n.nodeId)))
   }
   select.value=ids.length===1?ids[0]:''
   let n=available.find(n=>n.nodeId===select.value)
   const meta=insights.state()
   if(monitor&&n&&!n.online){ids=[];select.value="";n=null}
   if(monitor&&(!n?.online||monitor.id!==n.nodeId||monitor.ip!==n.ip||meta.unavailable||meta.paused))leave()
   toggle.textContent=monitor?L('overview.stop'):L('overview.quickCheck')
   toggle.title=L('overview.quickHint')
   toggle.disabled=!monitor&&(!n?.online||!n.ip||!!testing||!!meta.unavailable||!!meta.paused)
   toggle.hidden=!n?.online
   $('#resetSeries').setAttribute('aria-pressed',String(!ids.length))
   $('#compareLegend').replaceChildren(...ids.map((id,i)=>{
     const chip=button(available.find(x=>x.nodeId===id).name+' ×',()=>choose(ids.filter(v=>v!==id)))
     chip.title=L('overview.cancelCompare');chip.style.color=['var(--accent)','var(--blue)','var(--warning)'][i];return chip
   }))
   const mode=meta.unavailable?L('health.unavailableService'):meta.paused?L('overview.paused'):monitor?L('overview.interval'):n&&automation.smart(n.nodeId)?L('overview.monitoring'):''
   board.render({nodes,ids,meta,minutes,history,connected:connected(),mode})
   automation.summary(n)
   insights.availability(n||available.find(x=>x.nodeId===ids[0]),nodes)
   queueMicrotask(automation.context)
 }
 toggle.onclick=()=>{
   if(monitor){leave();draw();return}
   const n=mapped().find(p=>p.online&&p.nodeId===select.value)
   if(!n||testing)return
   monitor={id:n.nodeId,ip:n.ip}
   draw()
 }
 const resultFor=n=>{
   const t=tests.get(n.nodeId)
   if(t&&t.ip===n.ip&&Date.now()-t.time<60000)return t
 }
 async function probe(n){
   if(testing)return
   const request=testing={siteId:data.siteId,nodeId:n.nodeId,ip:n.ip}
   reach.repaint()
   if(view==='overview')draw()
   const result=await network.call('testConnection',{siteId:data.siteId,nodeId:n.nodeId}).catch(()=>({error:L('overview.failure')}))
   if(testing!==request)return
   testing=null
   if(mapped().some(p=>p.nodeId===n.nodeId&&p.online&&n.ip===p.ip)){
     const test={...result,time:Date.now(),ip:n.ip}
     tests.set(n.nodeId,test)
     setTimeout(()=>{
       if(tests.get(n.nodeId)!==test)return
       tests.delete(n.nodeId)
       reach.repaint()
       if(view==='overview')draw()
     },60000)
   }
   reach.repaint()
   if(view==='overview')draw()
   return result
 }
 function topology(nodes){
   const box=$('#branches')
   const focused=box.contains(document.activeElement)?document.activeElement.dataset.focus:null
   const rows=nodes.filter(n=>matches(n,filter.value)).sort((a,b)=>Number(b.online)-Number(a.online))
   $('#pathCount').textContent=connected()?rows.length+' / '+nodes.length:''
   box.replaceChildren()
   const pages=Math.ceil(rows.length/pageSize)
   pageIndex=Math.min(pageIndex,Math.max(0,pages-1))
   $('#pathPages').hidden=pages<=1
   $('#pathIndex').textContent=(pageIndex+1)+' / '+pages
   $('#prevPath').disabled=!pageIndex
   $('#nextPath').disabled=pageIndex+1>=pages
   if(!rows.length){
     box.append(el('p',data.stale?L('overview.waitingSync'):!connected()?L('overview.connect'):nodes.length?L('overview.filterEmpty'):L('overview.noPeers'),'no-path'))
     return
   }
   const origin=button('',()=>openNode(data.self),'origin')
   origin.title=L('overview.local')
   origin.append(icon('laptop'),el('strong',L('common.self')))
   const tree=el('div',null,'tree')
   const header=el('div',null,'node-head')
   header.append(...['',L('common.device'),L('overview.path'),L('overview.rates'),L('overview.delay'),L('overview.window')].map(x=>el('span',x)))
   tree.append(header)
   box.append(origin,tree)
   for(const n of rows.slice(pageIndex*pageSize,(pageIndex+1)*pageSize)){
     const row=el('div',null,'branch')
     const target=button('',()=>openNode(n),'destination')
     target.dataset.focus='node-'+n.nodeId
     const name=el('span')
     name.append(el('strong',n.name),el('small',n.ip||n.os||L('overview.addressPending')))
     target.append(icon(n.role||n.type==='server'?'server':n.type==='mobile'?'phone':'laptop'),name)
     target.title=L('overview.device',{name:n.name})
     const route=button(!n.online?L('common.offline'):n.route||L('devices.unconfirmedPath'),()=>{
       if(monitor)return
       select.value=n.nodeId
       select.onchange()
       $('.quality').scrollIntoView({block:'nearest'})
       select.focus({preventScroll:true})
     },'badge'+(n.online?' online':''))
     route.disabled=!!monitor
     route.dataset.focus='quality-'+n.nodeId
     route.setAttribute('aria-label',n.name+(n.online?L('overview.qualitySuffix'):L('overview.historySuffix')))
     route.title=n.idle&&n.route?L('overview.noActive',{route:n.route}):n.online?L('overview.qualityFor',{name:n.name}):L('overview.historyFor')
     row.dataset.path=n.online?n.path:'offline'
     if(n.path==='relay'&&n.online)route.title=L('overview.relayHint',{route:n.route||L('overview.relayPending')})
     row.title=L('overview.compareHint')
     const meta=insights.state()
     const speed=meta.agent?meta.rates?.[n.nodeId]:history.rate(n.nodeId)
     const rates=el('div',null,'node-rate')
     if(n.online&&speed)rates.append(el('small','↓ '+format(speed.down)),el('small','↑ '+format(speed.up)))
     else rates.append(el('small',!n.online&&n.seen?L('overview.lastSeen',{date:new Date(n.seen).toLocaleDateString(L.locale)}):'—'))
     const test=resultFor(n)
     const cell=el('div',null,'probe-cell')
     if(n.online&&n.nodeId&&n.ip){
       const running=testing?.nodeId===n.nodeId
       const b=button(running?L('overview.testing'):L('diagnostics.test'),()=>probe(n),'link')
       b.dataset.focus='probe-'+n.nodeId
       b.disabled=!!testing||!!monitor
       if(test&&!running){
         const detail=test.error?L('overview.failure'):test.received?
           L('overview.latency',{ms:test.ms<1?'<1':Math.round(test.ms),loss:Math.round(100*(1-test.received/test.sent))}):L('overview.noResponse')
         b.textContent=detail
         b.title=clock(test.time)+' · '+(test.error||L('overview.retry'))
       }
       cell.append(b)
     }else cell.append(el('small','—'))
     const pin=el('input')
     pin.type='checkbox';pin.checked=ids.includes(n.nodeId);pin.disabled=!n.nodeId
     pin.setAttribute('aria-label',L('overview.compare',{name:n.name}))
     pin.dataset.focus='compare-'+n.nodeId
     pin.onchange=()=>choose(pin.checked?[...ids,n.nodeId]:ids.filter(id=>id!==n.nodeId))
     pin.dataset.focus='compare-'+n.nodeId
     row.classList.toggle('selected',pin.checked)
     row.classList.toggle('fault',!!problem(n))
     row.style.setProperty('--weight',Math.min(5,1+Math.log10(1+((speed?.down||0)+(speed?.up||0))/1024))+'px')
     const sample=meta.samples?.find(x=>x.id===n.nodeId)?.quality
     if(!test&&sample?.sent&&cell.firstElementChild&&n.online&&!testing){
       cell.firstElementChild.textContent=(sample.ms==null?L('overview.timeout'):Math.round(sample.ms)+' ms')+' · '+Math.round(sample.loss)+'%'
       cell.firstElementChild.title=L('overview.sample',{time:clock(sample.time)})
     }
     row.append(pin,target,route,rates,cell,board.spark(n.nodeId))
     tree.append(row)
   }
   if(focused)Array.from(box.querySelectorAll('button,input')).find(b=>b.dataset.focus===focused)?.focus({preventScroll:true})
 }
 function draw(){
   const nodes=mapped()
   for(const [id,test] of tests)if(Date.now()-test.time>60000||!nodes.some(n=>n.online&&n.nodeId===id&&n.ip===test.ip))tests.delete(id)
   const at=insights.state().sampleAt||stamp
   $('#overviewStamp').textContent=at?(Date.now()-at>15000?L('overview.previousSample'):L('overview.latestSample'))+clock(at):L('common.reading')
   insights.events()
   for(const b of metrics.children){
     const key=b.dataset.kind
     b.querySelector('strong').textContent=connected()?nodes.filter(n=>matches(n,key)).length:'—'
     b.setAttribute('aria-pressed',String(filter.value===key))
   }
   const current=metrics.firstElementChild
   current.dataset.total=connected()?' / '+nodes.length:''
   current.setAttribute('aria-label',connected()?L('overview.onlineCount',{online:nodes.filter(n=>n.online).length,total:nodes.length}):L('overview.unknown'))
   const problem=reach.problem(),attention=$('#attention')
   const issue=nodes.find(n=>n.nodeId===problem?.id&&n.ip===problem.ip)
   const failures=new Set((insights.state().samples||[]).filter(x=>x.quality?.state==='unanswered').map(x=>x.id))
   const failed=nodes.find(n=>n.online&&failures.has(n.nodeId))
   const target=issue||failed
   attention.hidden=!target
   if(!attention.hidden){
     const label=target?target.name+(issue?L('overview.serviceWarning',{port:' · TCP '+problem.port}):L('overview.unreachable')):L('overview.statusHint',{status:$('#state').textContent})
     attention.title=label
     attention.replaceChildren(el('span',label),button(target?L('overview.show'):L('settings.help'),()=>{
       if(target)openNode(target)
       else{section('support');page('settings')}
     },'link'))
   }
   local();quality(nodes);topology(nodes)
   $('.route-key').hidden=!nodes.length||!$('#branches').classList.contains('map')
 }
 filter.onchange=()=>{pageIndex=0;draw()}
 $('#prevPath').onclick=()=>{pageIndex--;draw()}
 $('#nextPath').onclick=()=>{pageIndex++;draw()}
 $('#overviewRefresh').onclick=async e=>{
   const b=e.currentTarget
   b.disabled=true
   try{await refresh()}finally{b.disabled=false}
 }
 return {clearHistory(){tests.clear();history.sample({},[]);reach.reset();board.reset()},selection:()=>({minutes,compare:ids}),monitoring:()=>!!monitor,sample,draw,leave,probe,result:resultFor,probing:id=>id?testing?.nodeId===id:!!testing}
})()

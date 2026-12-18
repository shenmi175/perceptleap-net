const overview=(()=>{
 const history=trafficHistory(),filter=$('#pathFilter'),metrics=$('#metrics')
 const categories=[
   ['online','在线设备','devices'],['direct','直连','direct'],
   ['relay','中继','relay'],['offline','离线设备','offline']
 ]
 const pageSize=5
 let pageIndex=0,minutes=1,stamp,scope,points=[],cursor=null,testing=null
 const tests=new Map()
 const connected=()=>data.state==='Running'&&data.self?.online!==false
 const mapped=()=>connected()?[...data.peers||[],...data.shared||[]].map(manager.merge):[]
 const matches=(n,key)=>key==='all'||(key==='offline'?!n.online:n.online&&(key==='online'||key===(n.path||'unknown')))
 const clock=ms=>new Date(ms).toTimeString().slice(0,8)
 const format=v=>{
   if(v==null)return '—'
   const i=v>0?Math.min(3,Math.max(0,Math.floor(Math.log(v)/Math.log(1024)))):0
   return (v/1024**i).toFixed(i?1:0)+' '+['B','KB','MB','GB'][i]+'/s'
 }
 for(const [key,label,glyph] of categories){
   const b=button('',()=>{
     pageIndex=0
     filter.value=filter.value===key?'all':key
     draw()
     $('.paths').scrollIntoView({block:'nearest'})
   })
   b.dataset.kind=key
   b.append(icon(glyph),el('span',label),el('strong','—'))
   metrics.append(b)
 }
 function sample(s,counters){
   const id=s.state==='Running'&&s.self?.nodeId&&s.self.online!==false?JSON.stringify([s.siteId,s.self?.nodeId,s.account]):null
   if(id!==scope){scope=id;tests.clear();cursor=null;testing=null;pageIndex=0;filter.value='all'}
   stamp=Date.now()
   history.sample(id?s:{},counters,stamp)
 }
 function chart(){
   const windowMs=minutes*60000
   const last=history.points.at(-1)
   points=history.points.filter(p=>p.time>=stamp-windowMs)
   $('#rx').textContent=format(last?.down)
   $('#tx').textContent=format(last?.up)
   const peak=Math.max(1,...points.map(p=>Math.max(p.down,p.up)))
   const max=2**Math.ceil(Math.log2(peak))
   const area=$('#series')
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
   svg.setAttribute('viewBox','0 0 500 100')
   svg.setAttribute('preserveAspectRatio','none')
   svg.setAttribute('aria-hidden','true')
   const x=p=>500*(1-(stamp-p.time)/windowMs)
   let paths=''
   for(const k of ['up','down']){
     let prev=null
     const segments=[]
     for(const p of points){
       if(p[k]==null){prev=null;continue}
       if(!prev||p.time-prev.time>12000)segments.push([])
       segments.at(-1).push([x(p),98-94*p[k]/max])
       prev=p
     }
     for(const group of segments){
       const d='M'+group.join(' L')
       paths+='<path class="'+k+'" opacity=".10" d="'+d+' V100 H'+group[0][0]+' Z"/>'
       paths+='<path class="'+k+' stroke" vector-effect="non-scaling-stroke" d="'+d+(group.length===1?'h-2':'')+'"/>'
     }
   }
   svg.innerHTML=paths
   area.replaceChildren(svg,el('small',peak>1?format(max):'','ceiling'),el('small',minutes+' 分钟前','start'),el('small','当前','end'))
   const msg=$('#plotHint')
   msg.textContent=!connected()?'连接网络后显示流量':last?.down==null?'等待下一次采样':
     points.every(p=>!p.down&&!p.up)?'暂无流量':''
   msg.hidden=!msg.textContent
   inspect(cursor)
 }
 function inspect(pos){
   cursor=pos
   const tip=$('#reading')
   const available=points.filter(p=>p.down!==null)
   tip.hidden=pos===null||!available.length
   if(tip.hidden)return
   const p=available.reduce((a,b)=>Math.abs(a.time-pos)<Math.abs(b.time-pos)?a:b)
   if(Math.abs(p.time-pos)>12000){tip.hidden=true;return}
   tip.textContent=clock(p.time)+'　↓ '+format(p.down)+'　↑ '+format(p.up)
   tip.style.left=Math.max(0,Math.min($('#plot').clientWidth-tip.offsetWidth,
     $('#plot').clientWidth*(1-(stamp-p.time)/(minutes*60000))-tip.offsetWidth/2))+'px'
 }
 const plot=$('#plot')
 plot.onpointermove=e=>inspect(stamp-(plot.getBoundingClientRect().right-e.clientX)/plot.clientWidth*minutes*60000)
 plot.onpointerleave=plot.onblur=()=>inspect(null)
 plot.onkeydown=e=>{
   if(e.key==='Escape')inspect(null)
   if(!['ArrowLeft','ArrowRight'].includes(e.key))return
   e.preventDefault()
   const times=points.filter(p=>p.down!==null).map(p=>p.time)
   if(!times.length)return
   inspect(e.key==='ArrowLeft'?times.findLast(t=>t<(cursor??Infinity))??times[0]:
     times.find(t=>t>(cursor??0))??times.at(-1))
 }
 for(const b of $('#period').children)b.onclick=()=>{
   minutes=Number(b.dataset.minutes)
   for(const sibling of $('#period').children)sibling.setAttribute('aria-pressed',String(b===sibling))
   cursor=null
   chart()
 }
 function openNode(n){
   page('home')
   if(n.nodeId!==data.self?.nodeId){
     $('#find').value=''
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
   for(const [label,value] of [['设备',self.name],['私网 IP',self.ip],['私网 DNS',connected()?
     (!data.magicDNS?'站点未启用':data.dnsEnabled?'已启用':'本机未启用'):'—']]){
     const row=el('div')
     const text=el('strong',value||'—')
     text.title=text.textContent
     row.append(el('small',label),text)
     facts.append(row)
   }
   const action=$('#localAction')
   action.textContent=connected()?'本机详情与 DNS 诊断 →':'前往我的网络 →'
   action.onclick=()=>connected()?openNode(self):page('home')
 }
 async function probe(n){
   if(testing)return
   const request=testing={siteId:data.siteId,nodeId:n.nodeId}
   draw()
   const result=await network.call('testConnection',request).catch(()=>({error:'测试失败'}))
   if(testing!==request)return
   testing=null
   if(mapped().some(p=>p.nodeId===n.nodeId&&p.online&&n.ip===p.ip))
     tests.set(n.nodeId,{...result,time:Date.now(),ip:n.ip})
   if(view==='overview')draw()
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
     box.append(el('p',!connected()?'连接后查看设备路径':nodes.length?'没有符合筛选条件的设备':'暂无可见对端','no-path'))
     return
   }
   const origin=el('div',null,'origin')
   origin.append(icon('laptop'),el('strong','本机'))
   const tree=el('div',null,'tree')
   box.append(origin,tree)
   for(const n of rows.slice(pageIndex*pageSize,(pageIndex+1)*pageSize)){
     const row=el('div',null,'branch')
     const target=button('',()=>openNode(n),'destination')
     target.dataset.focus='node-'+n.nodeId
     const name=el('span')
     name.append(el('strong',n.name),el('small',n.ip||n.os||'暂无地址'))
     target.append(icon(n.role||n.type==='server'?'server':n.type==='mobile'?'phone':'laptop'),name)
     target.title=n.name+' · 查看详情'
     const route=el('span',!n.online?'离线':n.route||'路径待确认','badge'+(n.online?' online':''))
     route.title=n.online&&!n.route?'在线，尚无活动路径':route.textContent
     const speed=history.rate(n.nodeId)
     const rates=el('div',null,'node-rate')
     if(n.online&&speed)rates.append(el('small','↓ '+format(speed.down)),el('small','↑ '+format(speed.up)))
     else rates.append(el('small',!n.online&&n.seen?'最近在线 '+new Date(n.seen).toLocaleDateString():'—'))
     const test=tests.get(n.nodeId)
     const cell=el('div',null,'probe-cell')
     if(n.online&&n.nodeId&&n.ip){
       const running=testing?.nodeId===n.nodeId
       const b=button(running?'测试中…':'测试连接',()=>probe(n),'link')
       b.dataset.focus='probe-'+n.nodeId
       b.disabled=!!testing
       if(test&&!running){
         const detail=test.error?'测试失败':test.received?
           (test.ms<1?'<1':Math.round(test.ms))+' ms · 丢包 '+Math.round(100*(1-test.received/test.sent))+'%':'无响应 · 丢包 100%'
         b.textContent=detail
         b.title=clock(test.time)+' · '+(test.error||'重新测试')
       }
       cell.append(b)
     }else cell.append(el('small','—'))
     row.append(target,route,rates,cell)
     tree.append(row)
   }
   if(focused)Array.from(box.querySelectorAll('button')).find(b=>b.dataset.focus===focused)?.focus({preventScroll:true})
 }
 function draw(){
   const nodes=mapped()
   for(const [id,test] of tests)if(Date.now()-test.time>60000||!nodes.some(n=>n.online&&n.nodeId===id&&n.ip===test.ip))tests.delete(id)
   $('#overviewStamp').textContent=stamp?($('#autoRefresh').checked?'每 4 秒刷新':'手动刷新')+' · '+clock(stamp):'正在读取…'
   for(const b of metrics.children){
     const key=b.dataset.kind
     b.querySelector('strong').textContent=connected()?nodes.filter(n=>matches(n,key)).length:'—'
     b.setAttribute('aria-pressed',String(filter.value===key))
   }
   chart();local();topology(nodes)
 }
 filter.onchange=()=>{pageIndex=0;draw()}
 $('#prevPath').onclick=()=>{pageIndex--;draw()}
 $('#nextPath').onclick=()=>{pageIndex++;draw()}
 $('#overviewRefresh').onclick=async e=>{
   const b=e.currentTarget
   b.disabled=true
   try{await refresh()}finally{b.disabled=false}
 }
 return {sample,draw}
})()

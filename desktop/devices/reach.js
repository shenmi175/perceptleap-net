// Independent of account records. Discard evidence on identity, IP or availability changes.
const reach=(()=>{
 const eligible=(s,n)=>s.state==='Running'&&!s.stale&&s.self?.online&&n?.online&&n.ip&&n.nodeId&&!n.remote
 let bench=null,watchChange=null
 const watchFor=n=>automation.saved()?.portWatches?.[n?.nodeId]
 const ref=n=>({id:n.nodeId,nodeId:n.nodeId,ip:n.ip,siteId:data.siteId,owner:data.self.nodeId})
 function describe(r){
   if(!r)return '需对端原生 Agent 启用诊断并授权 TCP / UDP 45174。'
   if(!r.done)return '正在校验双向传输和 IPv4 分片限制…'
   if(r.code==='busy')return '请间隔 10 秒再试。'
   if(!r.time)return '未完成，请检查后台服务与设备状态。'
   const speed=x=>(x/1048576).toFixed(2)+' MiB/s'
   const rate=r.code==='ok'?'上传 '+speed(r.up)+' · 下载 '+speed(r.down):r.code==='incomplete'?'传输校验未完成':'TCP 未连接'
   const size=r.mtu>0?'IPv4 已通过 '+r.mtu+' B'+(r.mtu<1280?'，较大报文未通过，建议复测':''):r.mtu<0?'系统不支持禁止分片':'UDP 无响应'
   return [stamp(r.time),{direct:'直连',relay:'中继'}[r.path],rate,size].filter(Boolean).join(' · ')
 }
 let service=null,pending=null,expires
 const messages={connected:'连接成功，仅确认端口可连接',refused:'连接被拒绝',timeout:'连接超时，请核对路径、端口和访问策略',unreachable:'网络不可达，请先检测私网并确认对端已连接',
   changed:'设备已变更',busy:'请稍后重试',unavailable:'请刷新设备状态',failed:'连接失败',invalid:'端口无效'}
 const stamp=time=>new Date(time).toTimeString().slice(0,8)
 function label(test){
   return !test?'未检测':test.error?'检测失败':test.received?'可达':'无应答'
 }
 function current(n){
   return eligible(data,n)?overview.result(n):null
 }
 function reset(){service=pending=bench=watchChange=null;clearTimeout(expires)}
 function sample(s){
   const valid=r=>!r||[...s.peers||[],...s.shared||[]].some(n=>eligible(s,n)&&n.nodeId===r.id&&n.ip===r.ip)
   for(const r of [bench,watchChange]){
     if(r&&(!valid(r)||r.owner!==s.self?.nodeId||r.siteId!==s.siteId)){
       if(r===bench)bench=null
       else watchChange=null
     }
   }
   if(!valid(service)||!valid(pending))reset()
 }
 function repaint(){
   const panel=$('#reach')
   if(panel){
     const n=manager.current(panel.dataset.id)
     const test=current(n)
     const check=$('#checkPeer')
     check.disabled=!eligible(data,n)||overview.probing()
     check.textContent=overview.probing(n?.nodeId)?'检测中…':test?'重新检测':'测试连接'
     const status=$('#peerReach')
     status.textContent=test?'私网'+label(test)+(test?.received?' · '+(test.ms<1?'<1':Math.round(test.ms))+' ms':''):''
     status.dataset.ok=!!test?.received
     $('#reachTime').textContent=test?stamp(test.time)+(test.error?' · '+test.error:' · 收到 '+test.received+'/'+test.sent+' 次应答'):''
     const port=$('#servicePort')
     const match=service&&service.id===n?.nodeId&&service?.ip===n?.ip
     const active=pending&&pending.id===n?.nodeId
     $('#checkService').disabled=!!pending||!eligible(data,n)
     port.disabled=!!active
     $('#checkService').textContent=active?'检查中…':match&&Number(port.value)===service.port?'重新检测':'检查 TCP'
     $('#serviceResult').textContent=active?'正在连接，切网后可能需要几秒…':match&&Number(port.value)===service.port?
       stamp(service.time)+' · TCP '+service.port+' · '+(messages[service.code]||'检查失败'):'仅验证 TCP 连接，不验证应用功能。'
     const result=$('#serviceResult')
     result.classList.toggle('issue',!!(match&&!active&&Number(port.value)===service.port&&service.code!=='connected'))
     if(result.classList.contains('issue')&&service.code==='refused'){
       result.textContent+='。请检查目标服务是否开启，以及防火墙规则。'
     }
     const w=watchFor(n)
     const dns={ok:'匹配',disabled:'未启用',ipv4:'仅 IPv4',ipv6:'仅 IPv6',system:'系统未解析，私网 DNS 正常',missing:'未解析',partial:'部分匹配',conflict:'冲突'}
     const watch=$('#watchPort')
     watch.disabled=!!watchChange?.pending||!eligible(data,n)
     watch.textContent=w?'停止监测':'监测该端口'
     const state=w?.code==='connected'?'握手成功':w?.failures?'连续失败 '+w.failures+' 次':'等待首检'
     $('#watchState').textContent=watchChange?.id===n?.nodeId?watchChange.message:w?
       ['TCP '+w.port,w.at&&stamp(w.at),state,w.dns&&'DNS '+(dns[w.dns]||'待确认')].filter(Boolean).join(' · '):'每台设备可监测一个端口，后台每分钟检查，节流时每 5 分钟。'
     $('#benchRun').disabled=!!bench&&!bench.done||!eligible(data,n)
     $('#benchResult').textContent=describe(bench?.id===n?.nodeId?bench:null)
     if(test&&!test.received)$('#reachTime').textContent+=' · 请确认对端连接及访问策略'
   }
 }
 function mount(info,n,draft){
   if(!eligible(data,n))return
   const panel=el('div')
   panel.id='reach';panel.dataset.id=n.nodeId
   const head=el('div',null,'line'),status=el('strong'),time=el('small')
   status.id='peerReach';time.id='reachTime'
   const check=button('检测私网',()=>overview.probe(n),'link')
   check.id='checkPeer'
   head.append(status,check)
   const line=el('div',null,'tcp-line'),port=el('input'),result=el('small')
   port.id='servicePort';port.type='number';port.min=1;port.max=65535;port.required=true
   port.placeholder='服务端口';port.setAttribute('aria-label','TCP 服务端口')
   if(watchFor(n))port.value=watchFor(n).port
   if(service?.id===n.nodeId)port.value=service.port
   if(draft)port.value=draft.value
   if(pending?.id===n.nodeId)port.value=pending.port
   port.oninput=repaint
   result.id='serviceResult';result.setAttribute('role','status');status.setAttribute('role','status')
   const run=button('检查 TCP',async()=>{
     if(pending||!port.reportValidity())return
     const request=pending={id:n.nodeId,ip:n.ip,port:port.valueAsNumber}
     service=null;repaint()
     const r=await network.call('testService',{siteId:data.siteId,nodeId:n.nodeId,port:request.port}).catch(()=>({}))
     if(pending!==request)return
     pending=null
     service={...request,time:Date.now(),code:r?.code}
     clearTimeout(expires)
     expires=setTimeout(()=>{service=null;repaint();if(view==='overview')overview.draw()},60000)
     repaint()
   },'link')
   run.id='checkService'
   port.onkeydown=e=>{if(e.key==='Enter')run.click()}
   line.append(port,run)
   const checks=el('details',null,'advanced')
   checks.id='networkChecks';checks.open=!!draft?.open||service?.id===n.nodeId
   const label=el('label','TCP 服务端口');label.htmlFor=port.id
   checks.append(el('summary','网络诊断'),label,line,result)
   const watch=button('监测该端口',async()=>{
     if(watchChange?.pending||(!watchFor(n)&&!port.reportValidity()))return
     const q=watchChange={...ref(n),pending:true,message:'保存中…',port:watchFor(n)?0:port.valueAsNumber}
     repaint()
     const r=await network.call('watchPort',q).catch(()=>null)
     if(watchChange!==q)return
     watchChange=r?.ok?null:{...q,pending:false,message:r?.code==='limit'?'最多监测 8 台设备。':'保存失败，请检查后台服务。'}
     repaint()
     if(r?.ok)refresh()
   },'link')
   watch.id='watchPort'
   const measure=button('测速与 MTU · 约 4 MiB',async()=>{
     if(bench&&!bench.done)return
     const q=bench=ref(n)
     repaint()
     const r=await network.call('benchmark',q).catch(()=>null)
     if(bench===q){bench={...q,...r,done:true};repaint()}
   },'link')
   measure.id='benchRun'
   const state=el('small'),report=el('small')
   state.id='watchState';report.id='benchResult'
   for(const item of [state,report])item.setAttribute('role','status')
   checks.append(watch,state,measure,report)
   measure.hidden=report.hidden=n.fleet?!n.fleet.native:n.role!=='server'
   panel.append(head,time,checks)
   info.append(panel)
   repaint()
   if(draft?.focused)port.focus({preventScroll:true})
 }
 return {mount,repaint,sample,reset,problem:()=>service&&service.code!=='connected'?service:null}
})()

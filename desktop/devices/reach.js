// Independent of account records. Discard evidence on identity, IP or availability changes.
const reach=(()=>{
 const eligible=(s,n)=>s.state==='Running'&&!s.stale&&s.self?.online&&n?.online&&n.ip&&n.nodeId&&!n.remote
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
 function summary(n){
   const t=current(n)
   return t?' · 私网'+label(t):''
 }
 function reset(){service=pending=null;clearTimeout(expires)}
 function sample(s){
   const valid=r=>!r||[...s.peers||[],...s.shared||[]].some(n=>eligible(s,n)&&n.nodeId===r.id&&n.ip===r.ip)
   if(!valid(service)||!valid(pending))reset()
 }
 function repaint(){
   const panel=$('#reach')
   if(panel){
     const n=manager.current(panel.dataset.id)
     const test=current(n)
     const check=$('#checkPeer')
     check.disabled=!eligible(data,n)||overview.probing()
     check.textContent=overview.probing(n?.nodeId)?'检测中…':test?'重新检测':'检测私网'
     const status=$('#peerReach')
     status.textContent=label(test)+(test?.received?' · '+(test.ms<1?'<1':Math.round(test.ms))+' ms':'')
     status.dataset.ok=!!test?.received
     $('#reachTime').textContent=test?stamp(test.time)+(test.error?' · '+test.error:' · 收到 '+test.received+'/'+test.sent+' 次应答'):'在线状态由组网服务提供，实际可达性需单独检测。'
     const port=$('#servicePort')
     const match=service&&service.id===n?.nodeId&&service?.ip===n?.ip
     const active=pending&&pending.id===n?.nodeId
     $('#checkService').disabled=!!pending||!eligible(data,n)
     port.disabled=!!active
     const target=shortcuts.service(n||{})
     const preset=target&&Number(port.value)===target[3]
     $('#checkService').textContent=active?'检查中…':match&&Number(port.value)===service.port?'重新检测':preset?({web:'测试网页端口',storage:'测试共享端口',rdp:'测试远程端口'})[target[0]]:'检查 TCP'
     $('#serviceResult').textContent=active?'正在连接，切网后可能需要几秒…':match&&Number(port.value)===service.port?
       stamp(service.time)+' · TCP '+service.port+' · '+(messages[service.code]||'检查失败'):'仅验证 TCP 连接，不验证应用功能。'
     const result=$('#serviceResult')
     result.classList.toggle('issue',!!(match&&!active&&Number(port.value)===service.port&&service.code!=='connected'))
     if(result.classList.contains('issue')&&service.code==='refused'){
       result.textContent+='。请检查'+(preset?{storage:' NAS 的 SMB 文件共享',web:' HTTPS 服务',rdp:' Windows 远程桌面'}[target[0]]:'目标服务')+'是否开启，以及防火墙规则。'
     }
     if(test&&!test.received)$('#reachTime').textContent+=' · 请确认对端连接及访问策略'
   }
   const byId=new Map(manager.list().map(n=>[n.nodeId,n]))
   for(const row of document.querySelectorAll('.peer .reach-summary')){
     const n=byId.get(row.closest('.peer').dataset.id)
     row.textContent=summary(n)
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
   head.append(el('span','私网'),status,check)
   const line=el('div',null,'tcp-line'),port=el('input'),result=el('small')
   port.id='servicePort';port.type='number';port.min=1;port.max=65535;port.required=true
   port.placeholder='服务端口';port.setAttribute('aria-label','TCP 服务端口')
   port.value=shortcuts.service(n)?.[3]||''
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
   panel.append(head,time,line,result)
   info.append(panel)
   repaint()
   if(draft?.focused)port.focus({preventScroll:true})
 }
 return {mount,repaint,sample,reset,summary,problem:()=>service&&service.code!=='connected'?service:null}
})()

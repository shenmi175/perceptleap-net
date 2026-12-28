// Independent of account records. Discard evidence on identity, IP or availability changes.
const reach=(()=>{
 const eligible=(s,n)=>s.state==='Running'&&!s.stale&&s.self?.online&&n?.online&&n.ip&&n.nodeId&&!n.remote
 let bench=null,watchChange=null
 const watchFor=n=>automation.saved()?.portWatches?.[n?.nodeId]
 const ref=n=>({id:n.nodeId,nodeId:n.nodeId,ip:n.ip,siteId:data.siteId,owner:data.self.nodeId})
 function describe(r){
   if(!r)return L('diagnostics.needsAgent')
   if(!r.done)return L('diagnostics.running')
   if(r.code==='busy')return L('diagnostics.cooldown')
   if(!r.time)return L('diagnostics.incomplete')
   const speed=x=>L.fixed(x/1048576,2)+' MiB/s'
   const rate=r.code==='ok'?L('diagnostics.speeds',{up:speed(r.up),down:speed(r.down)}):r.code==='incomplete'?L('diagnostics.integrityIncomplete'):L('diagnostics.tcpOffline')
   const size=r.mtu>0?L('diagnostics.mtu',{size:r.mtu,notice:r.mtu<1280?L('diagnostics.mtuWarning'):''}):r.mtu<0?L('diagnostics.noDf'):L('diagnostics.udpTimeout')
   return [stamp(r.time),{direct:L('common.direct'),relay:L('common.relay')}[r.path],rate,size].filter(Boolean).join(' · ')
 }
 let service=null,pending=null,expires
 const messages=L.table(()=>({connected:L('diagnostics.tcpOk'),refused:L('diagnostics.refused'),timeout:L('diagnostics.timeout'),unreachable:L('diagnostics.unreachable'),
   changed:L('diagnostics.changed'),busy:L('diagnostics.retry'),unavailable:L('diagnostics.refresh'),failed:L('diagnostics.failed'),invalid:L('diagnostics.invalidPort')}))
 const stamp=time=>new Date(time).toTimeString().slice(0,8)
 function label(test){
   return !test?L('diagnostics.untested'):test.error?L('diagnostics.testFailed'):test.received?L('diagnostics.reachable'):L('diagnostics.noReply')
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
     check.textContent=overview.probing(n?.nodeId)?L('diagnostics.testing'):test?L('diagnostics.retest'):L('diagnostics.test')
     const status=$('#peerReach')
     status.textContent=test?L('diagnostics.privateResult',{status:label(test),latency:test?.received?' · '+(test.ms<1?'<1':Math.round(test.ms))+' ms':''}):''
     status.dataset.ok=!!test?.received
     $('#reachTime').textContent=test?stamp(test.time)+(test.error?' · '+test.error:L('diagnostics.replies',{received:test.received,sent:test.sent})):''
     const port=$('#servicePort')
     const match=service&&service.id===n?.nodeId&&service?.ip===n?.ip
     const active=pending&&pending.id===n?.nodeId
     $('#checkService').disabled=!!pending||!eligible(data,n)
     port.disabled=!!active
     $('#checkService').textContent=active?L('diagnostics.checking'):match&&Number(port.value)===service.port?L('diagnostics.retest'):L('diagnostics.checkTcp')
     $('#serviceResult').textContent=active?L('diagnostics.connecting'):match&&Number(port.value)===service.port?
       stamp(service.time)+' · TCP '+service.port+' · '+(messages[service.code]||L('diagnostics.failedCheck')):L('diagnostics.tcpOnly')
     const result=$('#serviceResult')
     result.classList.toggle('issue',!!(match&&!active&&Number(port.value)===service.port&&service.code!=='connected'))
     if(result.classList.contains('issue')&&service.code==='refused'){
       result.textContent+=L('diagnostics.tcpHelp')
     }
     const w=watchFor(n)
     const dns={ok:L('diagnostics.matched'),disabled:L('diagnostics.disabled'),ipv4:L('diagnostics.ipv4'),ipv6:L('diagnostics.ipv6'),system:L('diagnostics.systemDns'),missing:L('diagnostics.missing'),partial:L('diagnostics.partial'),conflict:L('diagnostics.conflict')}
     const watch=$('#watchPort')
     watch.disabled=!!watchChange?.pending||!eligible(data,n)
     watch.textContent=w?L('diagnostics.stop'):L('diagnostics.watch')
     const state=w?.code==='connected'?L('diagnostics.handshake'):w?.failures?L('diagnostics.consecutive',{count:w.failures}):L('diagnostics.firstCheck')
     $('#watchState').textContent=watchChange?.id===n?.nodeId?watchChange.message:w?
       ['TCP '+w.port,w.at&&stamp(w.at),state,w.dns&&'DNS '+(dns[w.dns]||L('common.pending'))].filter(Boolean).join(' · '):L('diagnostics.watchHint')
     $('#benchRun').disabled=!!bench&&!bench.done||!eligible(data,n)
     $('#benchResult').textContent=describe(bench?.id===n?.nodeId?bench:null)
     if(test&&!test.received)$('#reachTime').textContent+=L('diagnostics.checkPeer')
   }
 }
 function mount(info,n,draft){
   if(!eligible(data,n))return
   const panel=el('div')
   panel.id='reach';panel.dataset.id=n.nodeId
   const head=el('div',null,'line'),status=el('strong'),time=el('small')
   status.id='peerReach';time.id='reachTime'
   const check=button(L('diagnostics.testNetwork'),()=>overview.probe(n),'link')
   check.id='checkPeer'
   head.append(status,check)
   const line=el('div',null,'tcp-line'),port=el('input'),result=el('small')
   port.id='servicePort';port.type='number';port.min=1;port.max=65535;port.required=true
   port.placeholder=L('diagnostics.port');port.setAttribute('aria-label',L('diagnostics.tcpPort'))
   if(watchFor(n))port.value=watchFor(n).port
   if(service?.id===n.nodeId)port.value=service.port
   if(draft)port.value=draft.value
   if(pending?.id===n.nodeId)port.value=pending.port
   port.oninput=repaint
   result.id='serviceResult';result.setAttribute('role','status');status.setAttribute('role','status')
   const run=button(L('diagnostics.checkTcp'),async()=>{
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
   const label=el('label',L('diagnostics.tcpPort'));label.htmlFor=port.id
   checks.append(el('summary',L('diagnostics.title')),label,line,result)
   const watch=button(L('diagnostics.watch'),async()=>{
     if(watchChange?.pending||(!watchFor(n)&&!port.reportValidity()))return
     const q=watchChange={...ref(n),pending:true,message:L('common.saving'),port:watchFor(n)?0:port.valueAsNumber}
     repaint()
     const r=await network.call('watchPort',q).catch(()=>null)
     if(watchChange!==q)return
     watchChange=r?.ok?null:{...q,pending:false,message:r?.code==='limit'?L('diagnostics.limit'):L('diagnostics.saveError')}
     repaint()
     if(r?.ok)refresh()
   },'link')
   watch.id='watchPort'
   const measure=button(L('diagnostics.benchmark'),async()=>{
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

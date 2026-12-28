// Service discovery is on demand. No application traffic or logins are
// generated just by viewing a device or receiving a status update.
const privateServices=(()=>{
 const panel=$('#servicePane'),results=$('#serviceItems'),status=$('#serviceHint'),search=$('#serviceSearch')
 const root=$('.network-list')
 let active=false,seq=0,working=false,last='',items=[],timer,refreshing=false
 const checks=new Map()
 const labels=L.table(()=>({connected:L('services.tcpOk'),refused:L('diagnostics.refused'),timeout:L('common.timeout'),unreachable:L('common.unreachable'),changed:L('common.changed'),unavailable:L('common.unavailableShort'),busy:L('common.testing')}))
 const scope=()=>JSON.stringify([data.siteId,data.self?.nodeId,data.account,data.state])
 function update(){
   $('#catalogAdmin').hidden=!active||!fleet.canManage()
   if(active&&last!==scope()){
     items=[];results.replaceChildren();checks.clear();last=scope();seq++;working=refreshing=false;refresh()
   }
 }
 function show(open){
   if(open===active)return
   active=open;seq++;working=refreshing=false;clearInterval(timer)
   if(open){
     hideDetails(false)
     $('#filterMenu').hidePopover()
     if(quick.matches(':popover-open'))quick.hidePopover()
   }
   root.classList.toggle('service-mode',open)
   $('#devicesTab').setAttribute('aria-pressed',String(!open))
   $('#servicesTab').setAttribute('aria-pressed',String(open))
   panel.hidden=!open
   $('#list').hidden=open
   $('#manageHint').hidden=open
   $('#catalogAdmin').hidden=!open||!fleet.canManage()
   if(open){
     last=scope();refresh()
     timer=setInterval(()=>{if(view==='home'&&!document.hidden&&!modal.open&&!working)refresh(true)},60000)
   }else{
     search.value='';items=[];results.replaceChildren();checks.clear();status.replaceChildren()
   }
 }
 async function refresh(quiet=false){
   if(!active||working||refreshing)return
   const n=++seq,s=scope()
   refreshing=true
   if(!quiet&&!items.length)status.textContent=L('services.loading')
   const r=await network.call('directory',{op:'list'}).catch(()=>({error:L('services.error')}))
   if(n!==seq||s!==scope()||!active)return
   refreshing=false
   status.replaceChildren()
   const next=r?.items||[]
   const same=JSON.stringify(items)===JSON.stringify(next)
   items=next
   if(r?.login)status.append(L('services.verify'),button(L('common.verify'),manager.authorize,'link'))
   else if(!r?.items)status.textContent=r?.error||L('services.offline')
   else if(r.missing)status.textContent=L('services.waiting',{count:r.missing})
   else if(!items.length)status.textContent=fleet.canManage()?L('services.emptyAdmin'):L('services.empty')
   const now=Date.now()
   let expired=false
   for(const [key,check] of checks){
     if(check.until<=now||!items.some(i=>i.online&&key===checkKey(i))){checks.delete(key);expired=true}
   }
   if(!same||!quiet||expired)paint()
 }
 function checkKey(item){return JSON.stringify([item.to,item.id,item.address])}
 function verified(item){
   const check=checks.get(checkKey(item))
   if(!check||check.until<=Date.now())return ''
   return check.code==='trusted'?L('services.trusted',{date:new Date(check.expires).toLocaleDateString(L.locale)}):labels[check.code]||L('services.disconnected')
 }
 L.onChange(()=>{if(active&&!working)paint()})
 function paint(){
   const q=search.value.trim().toLowerCase()
   const filtered=items.filter(i=>[i.name,i.label,i.address,i.proto].join(' ').toLowerCase().includes(q))
   if(!filtered.length&&items.length){results.replaceChildren(el('p',L('services.noResults'),'directory-empty'));return}
   const rows=filtered.map(i=>{
     const tr=el('div',null,'service-item')
     const lead=el('div',null,'service-name'),badge=el('span',i.proto.toUpperCase(),'protocol-badge')
     const line=el('div',null,'line')
     line.append(el('strong',i.label),badge)
     lead.append(line,el('small',i.name+' · '+i.address))
     lead.title=i.label+' · '+i.name+' · '+i.address
     const result=el('small',i.online?verified(i)||L('services.deviceOnline'):L('services.deviceOffline'),'service-status')
     result.setAttribute('role','status')
     const buttons=el('div',null,'actions')
     const action=(op,name,style='')=>{
       const b=button(name,async()=>{
         if(working)return
         if(refreshing)return notify(L('services.refreshing'))
         const version=seq
         const old=result.textContent
         working=true
         buttons.inert=true
         result.textContent=op==='open'?L('services.checkingCertificate'):op==='copy'?L('common.copying'):L('services.testing')
         const r=await network.call('directory',{op,id:i.id,address:i.address}).catch(()=>({error:L('services.retry')}))
         if(version!==seq)return
         working=false;buttons.inert=false
         if(!r||r.error||r.login){
           if(op!=='copy')checks.delete(checkKey(i))
           result.textContent=op==='copy'?old:L('services.check')
           notify(r?.error||(r?.login?L('services.expired'):L('services.unavailableNow')))
           return
         }
         if(op==='check'){
           checks.set(checkKey(i),{code:r.code,expires:r.expires,until:Math.min(Date.now()+60000,r.expires||Infinity)})
         }else notify(op==='open'?L('services.opened'):L('services.copied'))
         result.textContent=verified(i)||(i.online?L('services.deviceOnline'):L('services.deviceOffline'))
       },style)
       b.disabled=!i.online&&op!=='copy'
       b.title=i.label+' · '+name
       buttons.append(b)
     }
     action('copy',L('common.copy'),'link')
     if(i.proto!=='udp')action('check',i.proto==='https'?L('services.verifyCertificate'):L('services.testPort'),'link')
     if(i.proto==='https')action('open',L('common.open'),'soft')
     tr.append(lead,result,buttons)
     return tr
   })
   results.replaceChildren(...rows)
 }
 function admin(s,editor,run){
   const box=editor(L('services.manage'))
   const nodes=s.devices.map(d=>({id:d.id,name:d.name})).concat(s.servers.filter(d=>d.nodeId&&!d.pending).map(d=>({id:d.nodeId,name:d.display||d.name})))
   const byId=id=>nodes.find(n=>n.id===id)
   box.className='directory-admin'
   const tools=el('div',null,'line'),add=button(L('services.register'),()=>edit(),'primary')
   add.disabled=!nodes.length
   tools.append(el('small',L('services.scope')),add)
   box.append(tools)
   if(!s.services.length)box.append(el('p',L('services.none')))
   for(const item of s.services){
     const row=el('div',null,'catalog-record'),name=byId(item.to)?.name||L('services.removed')
     const title=el('div')
     title.append(el('strong',item.label),el('small',name+' · '+item.proto.toUpperCase()+' '+item.port))
     row.append(title,el('small',item.stale?L('services.invalidBinding'):L('services.grants',{count:item.ids.length})))
     if(!item.stale)row.append(button(L('common.edit'),()=>edit(item),'link'))
     row.append(button(L('common.remove'),()=>run({...item,op:'unpublish',revision:s.revision}),'link danger'))
     box.append(row)
   }
   function edit(item){
     const form=editor(item?L('services.edit'):L('services.add'))
     const name=el('input'),to=el('select'),proto=el('select'),port=el('input'),path=el('input'),alias=el('input')
     name.placeholder=L('services.hint');name.maxLength=40;name.required=true;name.value=item?.label||''
     for(const d of nodes)to.add(new Option(d.name+' · #'+d.id,d.id))
     to.value=item?.to||nodes.find(n=>n.id!==data.self?.nodeId)?.id||nodes[0].id
     to.disabled=!!item
     for(const key of ['https','http','tcp','udp'])proto.add(new Option(key.toUpperCase(),key))
     proto.value=item?.proto||'https'
     port.type='number';port.min='1';port.max='65535';port.required=true;port.value=item?.port||443
     path.maxLength=160;path.placeholder='/';path.value=item?.path||''
     alias.maxLength=63;alias.placeholder=L('services.useDefault');alias.value=item?.alias||''
     function field(label,input,target=form){
       const row=el('label',label)
       row.className='catalog-field'
       input.setAttribute('aria-label',label)
       row.append(input);target.append(row)
       return row
     }
     field(L('services.name'),name)
     const line=el('div',null,'fleet-controls')
     field(L('services.device'),to,line);field(L('policy.protocol'),proto,line);field(L('services.port'),port,line)
     form.append(line)
     const web=field(L('services.path'),path),domain=field(L('services.alias'),alias)
     const preview=el('small')
     function changed(){
       web.hidden=!['https','http'].includes(proto.value)
       domain.hidden=proto.value!=='https'
       preview.textContent=proto.value==='https'?'https://'+(alias.value||byId(to.value)?.name)+'.'+(data.suffix||L('services.domain'))+(port.value==='443'?'':':'+port.value)+(path.value||'/')+
         (alias.value?L('services.aliasRequirements'):L('services.certificateRequirement')):
         proto.value==='http'?L('services.http'):proto.value==='tcp'?L('services.tcp'):L('services.endpoints')
     }
     proto.onchange=()=>{port.value=({https:443,http:80})[proto.value]||'';changed()}
     for(const input of [to,path,port,alias])input.oninput=changed
     changed()
     const actions=el('div',null,'actions')
     actions.append(button(L('common.return'),()=>admin(s,editor,run),'link'),button(L('services.save'),()=>{
       if(!name.reportValidity()||!port.reportValidity())return
       const webPath=web.hidden?'':path.value.trim(),host=domain.hidden?'':alias.value.trim()
       if(webPath&&(!webPath.startsWith('/')||webPath.includes('//')||webPath.slice(1).split('/').some(p=>p&&!/^[\w~-][\w~.-]*$/.test(p))))
         return notify(L('services.pathHint'))
       if(host&&!/^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host))return notify(L('services.aliasHint'))
       run({op:'publish',id:item?.id,to:to.value,port:port.valueAsNumber,proto:proto.value,
          label:name.value.trim(),path:webPath,alias:host,revision:s.revision})
     },'primary'))
     form.append(preview,actions)
     name.focus()
   }
 }
 $('#devicesTab').onclick=()=>show(false)
 $('#servicesTab').onclick=()=>show(true)
 $('#catalogAdmin').onclick=()=>fleet.directory()
 search.oninput=paint
 $('#lossResult .dismiss').onclick=()=>{$('#lossResult').hidden=true}
 $('#lossResult .review').onclick=()=>{page('settings');section('identity');showSessions(true);$('#checkSessions').scrollIntoView({block:'center'})}
 return {show,refresh,update,admin,active:()=>active}
})()

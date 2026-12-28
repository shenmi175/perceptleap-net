const securityEvents=(()=>{
 const names=L.table(()=>({
   access:L('common.policy'),device:L('devices.personal'),server:L('common.server'),service:L('common.services'),pairing:L('audit.pairing')
 }))
 const words=L.table(()=>({
   group:L('audit.group'),ungroup:L('audit.ungroup'),grant:L('audit.grant'),rule:L('audit.grant'),serverLink:L('audit.link'),peer:L('audit.peer'),mode:L('audit.mode'),
   rename:L('audit.rename'),note:L('audit.note'),expire:L('audit.expire'),delete:L('devices.remove'),lost:L('devices.lost'),remove:L('audit.remove'),
   cancel:L('audit.cancel'),issue:L('audit.issue'),publish:L('audit.publish'),unpublish:L('audit.unpublish'),
   timeout:L('audit.timeout'),locked:L('audit.locked'),'server-requested':L('audit.serverRequest'),withdrawn:L('audit.withdraw'),requested:L('audit.request'),
   'primary-set':L('audit.primary'),'primary-revoked':L('audit.revokePrimary'),cancelled:L('audit.cancelPair'),issued:L('audit.code'),rejected:L('audit.reject'),
   'server-approved':L('audit.approveServer'),approving:L('audit.confirm'),approved:L('audit.approve'),failed:L('audit.failed'),'keys-revoked':L('audit.revokeKeys')
 }))
 function open(){
   panel(L('settings.audit'))
   const box=el('div',null,'audit-view')
   box.id='fleetEditor'
   const controls=el('div',null,'line'),scope=el('select'),kind=el('select')
   scope.setAttribute('aria-label',L('audit.scope'));kind.setAttribute('aria-label',L('audit.type'))
   scope.add(new Option(L('audit.myAccount'),'mine'))
   if(fleet.canManage())scope.add(new Option(L('audit.site'),'site'))
   kind.add(new Option(L('audit.all'),''))
   for(const [k,label] of Object.entries(names))kind.add(new Option(label,k))
   const rows=el('div',null,'audit-rows'),note=el('small',L('audit.retention'))
   const reload=button(L('common.refresh'),()=>load(),'link'),more=button(L('audit.earlier'),()=>load(before),'link')
   controls.append(scope,kind,reload)
   box.append(controls,rows,more,note);content.append(box)
   let version=0,before
   function row(r){
     const entry=el('div',null,'audit-record'),main=el('div')
     const detail=r.detail||{},tags=[names[r.kind]]
     if(r.node)tags.push(L('audit.device',{id:r.node}))
     if(detail.mode)tags.push(detail.mode==='account'?L('policy.sameAccount'):L('audit.rulesOnly'))
     if(detail.port)tags.push((detail.proto||'tcp').toUpperCase()+' '+detail.port)
     if(detail.reverse)tags.push(L('audit.serverInitiated'))
     if(detail.group)tags.push(L('policy.groups'))
     if(detail.account)tags.push(L('audit.sameAccount'))
     if(detail.revoked)tags.push(L('audit.revoke'))
     else if(!detail.account&&!detail.group&&detail.count!==undefined)tags.push(L('audit.deviceCount',{count:detail.count}))
     const title=words[r.event]||L('audit.generic')
     const by=r.mine?L('audit.self'):L('audit.actor',{id:r.actor.slice(0,8)})
     main.append(el('strong',title),el('small',tags.join(' · ')+' · '+by))
     if(detail.ids?.length){
       const members=el('details')
       members.append(el('summary',r.event==='group'?L('audit.members'):r.event==='serverLink'?L('audit.sources'):L('audit.deviceId')),el('small',L.list(detail.ids.map(id=>'#'+id))))
       main.append(members)
     }
     const time=el('div',null,'audit-time')
     const label=({ok:L('common.done'),denied:L('audit.denied'),partial:L('audit.cleanup'),failed:L('audit.incomplete')})[r.result]
     time.append(el('span',label,r.result==='ok'?'':'warning'),el('small',new Date(r.at).toLocaleString(L.locale,{hour12:false})))
     entry.append(main,time)
     return entry
   }
   async function load(cursor){
     const seq=++version
     if(!cursor)rows.replaceChildren(el('p',L('common.reading')))
     more.hidden=true;reload.disabled=true
     const r=await network.call('fleet',{op:'events',kind:kind.value,scope:scope.value,before:cursor})
       .catch(()=>({error:L('common.unavailable')}))
     if(!box.isConnected||seq!==version||!modal.open)return
     reload.disabled=false
     if(!r?.items){
       if(r?.login)rows.replaceChildren(el('p',L('audit.signIn')),button(L('common.verify'),()=>{modal.close();manager.authorize()}))
       else if(cursor){notify(r?.error||L('common.readFailed'));more.hidden=false}
       else rows.replaceChildren(el('p',r?.error||L('common.readFailed')))
       return
     }
     before=r.before
     if(!cursor)rows.replaceChildren()
     if(!r.items.length&&!cursor)rows.append(el('p',L('audit.empty')))
     const y=rows.scrollTop
     rows.append(...r.items.map(row))
     rows.scrollTop=y
     more.hidden=!before
   }
   scope.onchange=kind.onchange=()=>load()
   load()
 }
 $('#securityEvents').onclick=open
 return {open}
})()

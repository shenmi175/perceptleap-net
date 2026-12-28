const fleet=(()=>{
 const text=(tag,value='',cls='')=>{
  const el=document.createElement(tag)
  el.className=cls;el.textContent=value
  return el
 }
 const button=(label,fn,cls='')=>{
  const b=text('button',label,cls);b.type='button';b.onclick=fn;return b
 }
 const time=t=>new Date(t).toLocaleTimeString(L.locale,{hour12:false})
 const labels=L.table(()=>({connected:L('fleet.reachable'),'dns-error':L('fleet.dns'),timeout:L('common.timeout'),refused:L('fleet.refused'),unreachable:L('common.unreachable'),unknown:L('diagnostics.untested')}))
 const entry=document.getElementById('accessMatrix')
 entry.onclick=()=>matrix()
 const protocol=i=>(i.proto||'tcp').toUpperCase()
 let snapshot,epoch=0,loading,saving=false,next=0
 function clear(){
  epoch++;entry.hidden=true;snapshot=null;loading=null;next=0
  if(document.getElementById('fleetEditor'))modal.close()
 }
 function merge(nodes){
  if(!snapshot)return nodes
  for(const s of snapshot.servers){
   // A stale live map may still contain the retired server during cleanup.
   // Keep exactly one non-addressable row, without reusing an old peer's IP.
   if(s.removing&&s.retireId){
    const old=nodes.findIndex(n=>n.role==='server'&&n.nodeId===s.retireId)
    if(old!==-1)nodes.splice(old,1)
   }
   const n=s.nodeId&&nodes.find(n=>n.nodeId===s.nodeId)
   if(n&&!n.role)continue
   const node={...n,name:s.display||s.name,note:s.note,created:s.created,role:'server',fleet:s,nodeId:s.nodeId||'pending-'+s.name,
    online:s.nodeId?s.online:null,remote:!n,addresses:s.ips,ip:s.ips[0]}
   if(n)nodes[nodes.indexOf(n)]=node
   else nodes.push(node)
  }
  return nodes
 }
 function label(s){
  if(s.removing)return L('fleet.retiring')
  if(s.pending)return s.until>Date.now()?L('fleet.pending'):L('fleet.expired')
  if(!s.seen)return L('fleet.waiting')
  if(s.native)return L('fleet.linux',{status:s.fresh?L('fleet.native'):L('fleet.stale')})
  if(!s.fresh)return L('fleet.serviceCount',{count:s.services.length})
  const failed=s.services.filter(i=>i.tcp!=='connected').length
  return L('fleet.status',{status:failed?L('fleet.failedServices',{count:failed}):L('fleet.services',{count:s.services.length})})
 }
 async function sync(force=false){
  if(saving||!force&&Date.now()<next||!data.self?.nodeId||document.hidden&&!force)return
  const version=epoch
  if(loading){
   if(!force)return loading
   await loading
   if(version!==epoch||saving||loading)return loading
  }
  const task=network.call('fleet',{op:'list',passive:true}).then(r=>{
   if(version!==epoch||saving)return
   next=Date.now()+(r?.servers?.length?30000:120000)
   snapshot=r?.servers?r:null
   draw()
  }).catch(()=>{if(version===epoch&&!saving){snapshot=null;draw()}})
  .finally(()=>{
   if(loading!==task)return
   entry.hidden=!snapshot?.groups;loading=null;privateServices.update()
  })
  loading=task
  return task
 }
 setInterval(()=>{if(view==='home'&&snapshot?.servers?.length&&!modal.open)sync()},15000)
 function groupEditor(g){
  const box=editorFor(g?L('fleet.editGroup'):L('fleet.newGroup')),revision=snapshot.revision
  const label=text('input')
  label.placeholder=L('fleet.groupName');label.maxLength=32;label.value=g?.label||''
  label.setAttribute('aria-label',L('fleet.groupName'))
  const fields=text('div','','fleet-devices')
  for(const d of snapshot.devices){
   const row=text('label'),cb=text('input')
   cb.type='checkbox';cb.value=d.id;cb.checked=!!g?.ids.includes(d.id)
   row.append(cb,d.name+' · '+d.ips[0]);fields.append(row)
  }
  box.append(label,fields)
  const affected=g?snapshot.peers?.rules.filter(r=>r.group===g.id)||[]:[]
  if(g?.rules.length||affected.length){
   box.append(text('strong',L('fleet.warning')))
   for(const r of affected)box.append(text('small',L('fleet.endpoint',{target:snapshot.devices.find(d=>d.id===r.to)?.name,protocol:protocol(r),port:r.port})))
   for(const r of g.rules)box.append(text('small',r.server+' · '+(r.reverse?L('audit.serverInitiated'):L('fleet.fromDevice'))+' · '+protocol(r)+' '+r.port))
  }
  const actions=text('div','','actions')
  const payload={revision,group:g?.id,count:(g?.rules.length||0)+affected.length}
  actions.append(button(L('common.return'),()=>matrix('groups'),'link'))
  if(g)actions.append(button(L('audit.ungroup'),()=>run({...payload,op:'ungroup',label:g.label}),'link'))
  actions.append(button(L('audit.group'),()=>{
   const ids=[...fields.querySelectorAll(':checked')].map(cb=>cb.value)
   if(!label.value.trim()||!ids.length)return notify(L('fleet.incomplete'))
   run({...payload,op:'group',label:label.value.trim(),ids})
  },'primary'))
  box.append(actions)
 }
 function matrix(section='peers'){
  if(!snapshot)return notify(L('fleet.reload'))
  const box=editorFor(L('common.policy'))
  box.className='access-matrix'
  if(snapshot.peers){
   endpointAccess.tabs(box,section,matrix)
   if(section==='peers')return endpointAccess.render(box,snapshot,{editorFor,run,matrix})
  }
  if(!snapshot.peers||section==='groups'){
  const head=text('div','','line')
  head.append(text('strong',L('fleet.groups')),button(L('fleet.createGroup'),()=>groupEditor(),'link'))
  box.append(head)
  const groups=text('div','','actions')
  for(const g of snapshot.groups)groups.append(button(g.label+' · '+g.ids.length,()=>groupEditor(g)))
  if(!snapshot.groups.length)groups.append(text('small',L('fleet.sync')))
  box.append(groups)
  if(snapshot.peers)return
  }
  const tools=text('div','','actions'),filter=text('select')
  filter.setAttribute('aria-label',L('fleet.filter'))
  filter.add(new Option(L('fleet.all'),''))
  for(const s of snapshot.servers)if(s.nodeId)filter.add(new Option(s.display||s.name,s.name))
  tools.append(filter)
  const wrap=text('div','','access-grid')
  box.append(tools,wrap,text('small',L('fleet.legend')))
  function paint(){
   const table=text('table'),header=text('tr')
   header.append(text('th',L('fleet.serverPort')))
   for(const d of snapshot.devices){
    const th=text('th',d.name);th.title=d.ips.join(' · ');header.append(th)
   }
   table.append(header)
   tools.replaceChildren(filter)
   for(const s of snapshot.servers){
    if(!s.nodeId||filter.value&&filter.value!==s.name)continue
    if(filter.value&&s.native&&s.fresh&&!s.locked){
     tools.append(button(L('fleet.inbound'),()=>authorize(s),'link'),button(L('fleet.reverse'),()=>authorize(s,null,true),'link'))
    }
    if(s.locked){
     const tr=text('tr'),td=text('td',L('fleet.review',{name:s.display||s.name}))
     td.colSpan=header.children.length;tr.append(td);table.append(tr);continue
    }
    for(const reverse of [false,true])for(const item of reverse?s.outbound||[]:s.services){
     const tr=text('tr'),th=text('th'),edit=()=>authorize(s,item,reverse)
     th.append(button((s.display||s.name)+' · '+protocol(item)+' '+item.port,edit,'link'))
     const g=snapshot.groups.find(g=>g.id===item.group)
     th.append(text('small',(reverse?L('fleet.toDevice'):L('fleet.from'))+(g?' · '+g.label:'')))
     tr.append(th)
     for(const d of snapshot.devices){
      const allowed=item.account?snapshot.mine.includes(d.id):item.ids.includes(d.id)
      const cell=text('td',allowed?item.account?L('fleet.allLabel'):'✓':'—',allowed?'allowed':'')
      cell.title=d.name+(allowed?L('fleet.allowed'):L('fleet.noGrant'))
      tr.append(cell)
     }
     table.append(tr)
    }
   }
   wrap.replaceChildren(table.children.length===1?text('p',L('fleet.noRules')):table)
  }
  filter.onchange=paint;paint()
  endpointAccess.between(box,snapshot,{editorFor,run,matrix})
 }
 function editorFor(title){
  panel(title)
  const box=text('div')
  box.id='fleetEditor'
  content.append(box)
  return box
 }
 function editServer(s,op){
  const box=editorFor(op==='note'?L('devices.editNote'):L('fleet.rename'))
  const input=text('input'),revision=snapshot.revision
  input.value=op==='note'?s.note||'':s.display||s.name
  input.maxLength=op==='note'?120:47
  input.setAttribute('aria-label',op==='note'?L('fleet.note'):L('fleet.name'))
  if(op==='rename'){
   input.required=true
   input.pattern='[a-z](?:[a-z0-9\\-]{0,45}[a-z0-9])?'
   box.append(text('p',L('fleet.nameRules')))
  }
  box.append(input,button(L('common.save'),()=>{
   if(input.reportValidity())run({op,revision,name:s.name,nodeId:s.nodeId,value:input.value.trim()})
  },'primary'))
  input.focus()
 }
 function authorize(s,item,reverse=false){
  const box=editorFor(item?L('fleet.grant',{protocol:protocol(item),port:item.port}):L('fleet.addPort'))
  const proto=text('select')
  proto.setAttribute('aria-label',L('policy.transport'))
  for(const key of ['tcp','udp'])proto.add(new Option(key.toUpperCase(),key))
  proto.value=item?.proto||'tcp'
  if(!item&&s.native&&snapshot.groups)box.append(proto)
  box.append(text('strong',reverse?L('fleet.toPersonal',{server:s.display||s.name}):L('fleet.toServer',{server:s.display||s.name})))
  let port
  if(!item){
   port=text('input');port.type='number';port.min='1';port.max='65535';port.required=true
   port.placeholder=reverse?L('fleet.personalPort'):L('fleet.hostPort');port.setAttribute('aria-label',port.placeholder)
   box.append(port)
   item={target:L('fleet.host'),ids:[]}
  }
  const fields=text('div','','fleet-devices'),revision=snapshot.revision
  const inherit=text('input')
  inherit.type='checkbox';inherit.checked=!!item.account
  if(!reverse&&(snapshot.canInherit||item.account)){
   const label=text('label')
   label.append(inherit,L('fleet.allPersonal'))
   inherit.disabled=!s.fresh&&!item.account
   inherit.onchange=()=>{fields.hidden=inherit.checked}
   inherit.onchange()
   box.append(label)
  }
  const select=text('select')
  select.setAttribute('aria-label',L('fleet.group'))
  select.add(new Option(L('policy.selected'),''))
  for(const g of snapshot.groups||[])select.add(new Option(L('policy.groupSize',{group:g.label,count:g.ids.length}),g.id))
  select.value=item.group||''
  if(select.options.length>1)box.append(select)
  for(const option of select.options)option.disabled=!s.fresh&&!!option.value
  function scope(){
   select.hidden=inherit.checked
   fields.hidden=inherit.checked||!!select.value
  }
  inherit.onchange=select.onchange=scope
  scope()
  for(const d of snapshot.devices){
   const l=text('label'),cb=text('input')
   cb.type='checkbox';cb.value=d.id;cb.checked=!item.group&&item.ids.includes(d.id)
   cb.disabled=!s.fresh&&!cb.checked
   l.append(cb,' '+d.name+' · '+d.ips[0]);fields.append(l)
  }
  box.append(text('p',L('fleet.grantHelp',{direction:reverse?L('fleet.chooseDestination'):L('fleet.chooseSource'),stale:!s.fresh?L('fleet.staleHelp'):''})),fields,
   button(L('fleet.saveGrant'),()=>{
    if(proto.value==='udp'&&!snapshot.groups)return notify(L('errors.unsupported'))
    if(port&&!port.reportValidity())return
    if(port&&(reverse?s.outbound||[]:s.services).some(i=>i.port===port.valueAsNumber&&(i.proto||'tcp')===proto.value))return notify(L('fleet.alreadyGranted'))
    if(port&&!inherit.checked&&!select.value&&!fields.querySelector(':checked'))return notify(L('fleet.selectDevices'))
    return run({op:'grant',existing:!port,name:s.name,revision,port:port?port.valueAsNumber:item.port,
    reverse,proto:proto.value,group:inherit.checked?'':select.value,label:select.selectedOptions[0]?.textContent,
    account:inherit.checked,ids:inherit.checked||select.value?[]:[...fields.querySelectorAll(':checked')].map(i=>i.value)})},'primary'))
 }
 function details(info,s){
  const box=text('div','','fleet-services')
  if(s.removing){
   box.append(text('strong',L('fleet.revoked')),
     text('small',L('fleet.pendingRemoval')),
     button(L('fleet.continueRemoval'),()=>run({op:'remove',name:s.name,nodeId:s.retireId,value:s.display,revision:snapshot.revision}),'link danger'))
   info.append(box)
   return
  }
  if(s.agentVersion)box.append(text('small',L('fleet.autoUpdates',{agent:'Agent '+s.agentVersion.version,status:s.agentVersion.auto?L('common.enabled'):L('diagnostics.disabled')})))
  if(s.nodeId&&!s.pending&&s.display){
   const tools=text('div','','fleet-actions')
   tools.append(button(L('common.rename'),()=>editServer(s,'rename'),'link'),button(L('common.note'),()=>editServer(s,'note'),'link'))
   if(!s.locked)tools.append(button(L('common.remove'),()=>run({op:'remove',name:s.name,nodeId:s.nodeId,value:s.display,revision:snapshot.revision}),'link danger'))
   box.append(tools)
  }
  box.append(text('strong',(s.native?L('fleet.accessLabel'):L('fleet.servicesLabel'))+s.services.length),text('small',s.pending?L('fleet.pendingAgent',{time:time(s.until)}):!s.seen?L('fleet.firstReport'):(s.fresh?(s.native?L('fleet.lastReport'):L('fleet.backendCheck')):L('fleet.stale'))+' · '+new Date(s.seen).toLocaleString(L.locale)))
  if(s.native&&!s.locked&&s.fresh)box.append(button(L('fleet.authorize'),()=>authorize(s),'link'))
  for(const item of s.services){
   const row=text('div','','fleet-route')
   row.append(text('strong',protocol(item)+' '+item.port+' → '+(s.native?L('fleet.host'):item.target)),text('small',s.native?L('policy.granted'):labels[item.tcp],s.native||item.tcp==='connected'?'ok':'warn'))
   if(!s.locked)row.append(button(item.account?L('fleet.inherit'):item.group?snapshot.groups.find(g=>g.id===item.group)?.label:L('fleet.devices',{count:item.ids.length}),()=>authorize(s,item),'link'))
   box.append(row)
  }
  if(s.native&&s.outbound){
   box.append(text('strong',L('fleet.outbound',{count:s.outbound.length}),'fleet-direction'))
   if(!s.locked&&s.fresh)box.append(button(L('fleet.addReverse'),()=>authorize(s,null,true),'link'))
   for(const item of s.outbound){
    const row=text('div','','fleet-route')
    row.append(text('strong',L('fleet.toPersonal',{server:protocol(item)+' '+item.port})))
    if(!s.locked)row.append(button(item.group?snapshot.groups.find(g=>g.id===item.group)?.label:L('fleet.devices',{count:item.ids.length}),()=>authorize(s,item,true),'link'))
    box.append(row)
   }
  }
  if(s.pending){
   box.append(button(L('audit.cancel'),()=>run({op:'cancel',name:s.name}),'link'))
  }
  else if(s.locked&&s.seen)box.append(text('small',L('fleet.reviewError')))
  info.append(box)
 }
 async function run(cmd){
  if(saving)return
  const box=document.getElementById('fleetEditor'),version=epoch
  if(box)box.inert=true
  saving=true
  try{
   const r=await network.call('fleet',cmd)
   if(version!==epoch||r?.cancel)return
   if(!r?.ok){
    notify(r?.error||L('fleet.incompleteAction'))
    if(r?.partial&&cmd.op==='remove'){saving=false;await sync(true)}
    return
   }
   saving=false
   await sync(true)
   if(version!==epoch)return
   if(['publish','unpublish','mode','peer','grant','group','ungroup','remove'].includes(cmd.op))privateServices.refresh()
   const editing=box?.isConnected&&modal.open
   if(editing){
    if(['group','ungroup'].includes(cmd.op)&&snapshot?.groups)matrix('groups')
    else if(cmd.op==='serverLink'&&snapshot?.serverLinks)matrix('servers')
    else if(['mode','peer'].includes(cmd.op)&&snapshot?.peers)matrix('peers')
    else if(['publish','unpublish'].includes(cmd.op)&&snapshot?.services)privateServices.admin(snapshot,editorFor,run)
    else modal.close()
   }
   if(!modal.open||editing)notify(!snapshot?L('fleet.savedRefreshError'):cmd.op==='remove'?L('fleet.removed'):cmd.op==='grant'?L('fleet.accessUpdated'):L('common.saved'))
  }catch{if(version===epoch)notify(L('fleet.readError'))}
  finally{saving=false;if(box)box.inert=false}
 }
 function directory(){
   if(!snapshot?.services)return notify(L('fleet.admin'))
   privateServices.admin(snapshot,editorFor,run)
 }
 return {clear,merge,label,details,sync,matrix,directory,canManage:()=>!!snapshot?.services}
})()

// Merge network visibility with independently authorized personal records by node ID.
const manager=(()=>{
 const hint=$('#manageHint')
 const call=command=>network.call('devices',command).catch(()=>({temporary:true,error:'设备服务暂不可用。'}))
 let records=new Map(),scope='',generation=0,saving=false,writable=false,login=false,loading=false
 const identity=()=>['Running','Stopped'].includes(data.state)&&data.self?.nodeId?
   JSON.stringify([data.siteId,data.self.nodeId,data.state]):''
 // Drafts remain in memory for this site's local node and account only.
 const drafts=new Map()
 let owner='',loaded=0,checked=0,cached=false
 function pending(n){return !!n&&!n.role&&writable&&records.has(n.nodeId)&&drafts.has(n.nodeId)}
 function clear(){
   drafts.clear()
   $('#info .device-form')?.remove()
   generation++;loaded=checked=0;cached=false;records.clear();hint.replaceChildren()
   writable=false;login=false;loading=false;scope=''
 }
 function sync(force=false,updated=false){
   const key=identity()
   const next=JSON.stringify([data.siteId,data.self?.nodeId,data.account])
   if(key!==scope||owner!==next){
     if(owner!==next||!key)clear()
     else{generation++;loading=false}
     scope=key;owner=next
     if(key)load()
   }
   else if(key&&!loading&&(force||updated))load(force)
 }
 function merge(n){
   const r=!n.role&&records.get(n.nodeId)
   if(!r)return n
   // Inventory records can remain after a peer disappears from the live map.
   const stale=cached||data.stale||Date.now()-loaded>30000||(r.online&&data.state==='Running')
   const online=n.remote?(stale?null:!!r.online):n.online
   return {...n,name:r.name,note:r.note,created:r.created,revision:r.revision,
     expiry:n.expiry||(Date.parse(r.expiry)>0?Date.parse(r.expiry):0),online,seen:n.seen||(Date.parse(r.seen)>0?Date.parse(r.seen):0)}
 }
 function list(){
   const nodes=data.state==='Running'?[...(data.peers||[]),...(data.shared||[])]:[]
   const known=new Set([data.self?.nodeId,...nodes.map(n=>n.nodeId)])
   for(const r of records.values()){
     if(!known.has(r.id))nodes.push({nodeId:r.id,remote:true,addresses:r.addresses,ip:r.addresses.find(a=>!a.includes(':'))||r.addresses[0]})
   }
   return fleet.merge(nodes.map(merge))
 }
 function current(id){
   if(!id)return
   if(id===data.self?.nodeId)return merge(data.self)
   return list().find(n=>n.nodeId===id)
 }
 async function load(force=false){
   if(!scope)return
   const attempt=++generation
   loading=true
   describe()
   const r=await call({action:'list',force})
   if(attempt!==generation||scope!==identity())return
   checked=Date.now()
   loading=false
   hint.replaceChildren()
   cached=!!(r.temporary&&loaded&&records.size)
   if(cached){
     writable=false
     hint.append(el('span','设备管理暂时离线 · 显示 '+new Date(loaded).toLocaleTimeString()+' 的只读记录，草稿已保留。'),button('重试',()=>sync(true),'link'))
     draw()
     return
   }
   if(!r.devices||!r.writable)drafts.clear()
   if(r.devices||r.login)fleet.sync(force)
   loaded=r.devices?checked:0
   records=new Map((r.devices||[]).map(n=>[n.id,n]))
   if(r.devices)for(const id of drafts.keys())if(!records.has(id))drafts.delete(id)
   writable=!!r.writable
   login=!!r.login
   if(r.error)hint.append(el('span',r.error),button('重试',()=>load(true),'link'))
   else if(r.enrolled===false)hint.append(el('span','待确认首台设备。请保持本机在线并使用同一账号登录。'),button('重新验证',()=>load(true),'link'))
   draw()
 }
 function describe(){
   $('#sessionState').textContent=!scope?'本机接入网络后可管理设备':!loaded&&loading?'正在获取设备权限…':
     cached?'同步中断，暂时只读':login?'管理操作需要验证，不影响组网连接':hint.textContent?'暂时无法核对权限':writable?'已授权，可管理个人设备':'当前仅可查看'
   $('#sessionState').parentElement.parentElement.hidden=!cached&&!hint.textContent
 }
 function options(n){
   const r=records.get(n.nodeId)
   if(!scope||!writable||!r||n.role)return []
   const items=[['修改名称',()=>edit(r,'rename')],['编辑备注',()=>edit(r,'note')]]
   if(!r.current)items.push(['使登录过期',()=>save(r,'expire',r.name)],['删除设备',()=>save(r,'delete',r.name)])
   return items
 }
 function actions(n,info){
   if(n.role||!n.nodeId||!scope)return
   const record=records.get(n.nodeId)
   if(!record){
     if(loading&&!loaded)info.append(el('small','正在同步设备权限…','pending'))
     else if(login)info.append(button('管理设备…',authorize,'link'))
     return
   }
   if(!writable){
     if(cached&&drafts.has(n.nodeId))info.append(el('small','未保存草稿已保留，权限恢复后可继续编辑。','draft-mark'))
     return
   }
   const choices=options(n)
   const group=el('div',null,'device-actions')
   for(const [name,fn] of choices.slice(0,2))group.append(button(name,fn,'link'))
   info.append(group)
   const draft=drafts.get(n.nodeId)
   if(draft)edit(record,draft.action,false)
   if(!record.current){
     const more=el('details',null,'danger-zone')
     more.append(el('summary','更多操作'))
     for(const [name,fn] of choices.slice(2))more.append(button(name,fn,name==='删除设备'?'danger':''))
     info.append(more)
   }
 }
 function edit(n,action,focus=true){
   const previous=drafts.get(n.id)
   if(previous&&previous.action!==action){
     notify('请先保存或取消当前草稿。')
     return
   }
   const rename=action==='rename'
   $('#info .device-form')?.remove()
   const form=el('form',null,'device-form'),input=el('input')
   form.dataset.id=n.id
   const original=(rename?n.name:n.note)||''
   input.setAttribute('aria-label',rename?'设备名称':'设备备注')
   input.value=previous?.value??original
   input.oninput=()=>{
     if(input.value===original)drafts.delete(n.id)
     else drafts.set(n.id,{action,value:input.value,revision:n.revision})
     devices()
   }
   input.maxLength=rename?63:120
   input.required=rename
   input.placeholder=rename?'例如 home-pc':'例如 书房电脑'
   if(rename)input.pattern='[a-z0-9](?:[a-z0-9\\-]{0,61}[a-z0-9])?'
   const submit=el('button','保存','primary')
   form.append(input,el('small',rename?'使用小写字母、数字和中间的短横线。改名会影响私网域名。':'最多 120 个字符，同账号同步。清空后保存可移除备注。'),submit)
   form.onsubmit=e=>{e.preventDefault();save(n,action,input.value.trim())}
   if(previous&&previous.revision!==n.revision){
     form.prepend(el('small','设备信息已更新。当前值为「'+original+'」，请核对草稿后再保存。','draft-mark'))
   }
   const discard=()=>{drafts.delete(n.id);form.remove();devices()}
   const cancel=button('取消',discard)
   cancel.type='button'
   form.append(cancel)
   form.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();discard()}}
   $('#info').append(form)
   if(focus){input.focus();input.select()}
 }
 async function save(n,action,value){
   if(saving||!writable||cached||!records.has(n.id))return
   const atOwner=owner,submitted=drafts.get(n.id),form=$('#info .device-form')
   saving=true
   const controls=[...document.querySelectorAll('#content button:not(:disabled),#info button:not(:disabled)')]
   controls.forEach(b=>b.disabled=true)
   const result=await call({action,id:n.id,value,revision:n.revision})
   saving=false
   controls.forEach(b=>b.disabled=false)
   if(result.cancel||atOwner!==owner)return
   if(result.ok&&action==='delete')shortcuts.forget(n.id)
   if(result.ok&&(action==='delete'||submitted===drafts.get(n.id)&&['note','rename'].includes(action))){
     drafts.delete(n.id)
     if(form?.dataset.id===n.id)form.remove()
   }
   if(view!=='home'){if(result.ok){await refresh();load()}return}
   if(result.error){notify(result.error);return}
   if(result.login)return authorize() // Keep the draft. Never replay a mutation.

   if(action==='delete'&&detailRef?.nodeId===n.id)hideDetails(false)
   notify(({rename:'名称已修改',note:'备注已保存',expire:'已使登录过期，请稍后刷新',delete:'设备已删除'})[action])
   await refresh();load()
 }
 async function authorize(){
   const r=await call({action:'authorize'})
   if(r.error)notify(r.error)
 }
 return {sync,clear,pending,describe,authorize,options,list,merge,current,actions,status:()=>[writable,login,cached,loading&&!loaded,!!hint.textContent]}
})()

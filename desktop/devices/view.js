// Merge network visibility with independently authorized personal records by node ID.
const manager=(()=>{
 const hint=$('#manageHint')
 const call=command=>network.call('devices',command).catch(()=>({error:'设备服务暂不可用。'}))
 let records=new Map(),scope='',generation=0,saving=false,writable=false,login=false,loading=false
 const identity=()=>['Running','Stopped'].includes(data.state)&&data.self?.nodeId?
   JSON.stringify([data.siteId,data.self.nodeId,data.state]):''
 function clear(){
   generation++;records.clear();hint.replaceChildren()
   writable=false;login=false;loading=false;scope=''
 }
 function sync(force=false){
   const key=identity()
   if(key!==scope){clear();scope=key;if(key)load()}
   else if(force&&key&&!loading)load()
 }
 function merge(n){
   const r=!n.role&&records.get(n.nodeId)
   if(!r)return n
   return {...n,name:r.name,note:r.note,created:r.created,revision:r.revision,
     online:n.remote?r.online:n.online,seen:n.seen||r.seen}
 }
 function list(){
   const nodes=data.state==='Running'?[...(data.peers||[]),...(data.shared||[])]:[]
   const known=new Set([data.self?.nodeId,...nodes.map(n=>n.nodeId)])
   for(const r of records.values()){
     if(!known.has(r.id))nodes.push({nodeId:r.id,remote:true,addresses:r.addresses,ip:r.addresses.find(a=>!a.includes(':'))||r.addresses[0]})
   }
   return nodes.map(merge)
 }
 function current(id){
   if(!id)return
   if(id===data.self?.nodeId)return merge(data.self)
   return list().find(n=>n.nodeId===id)
 }
 async function load(){
   if(!scope)return
   const attempt=++generation
   loading=true
   describe()
   const r=await call({action:'list'})
   if(attempt!==generation||scope!==identity())return
   loading=false
   hint.replaceChildren()
   records=new Map((r.devices||[]).map(n=>[n.id,n]))
   writable=!!r.writable
   login=!!r.login
   if(r.error)hint.append(el('span',r.error),button('重试',()=>load(),'link'))
   draw()
 }
 function describe(){
   $('#sessionState').textContent=!scope?'本机接入网络后可管理设备':loading?'正在同步权限…':
     login?'登录后可管理个人设备':hint.textContent?'暂时无法核对权限':writable?'已登录，可管理个人设备':'当前仅可查看'
   $('#signIn').hidden=!scope||!login||loading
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
     if(loading)info.append(el('small','正在同步设备权限…','pending'))
     else if(login)info.append(button('登录屿连以管理设备',authorize,'link'))
     return
   }
   if(!writable)return
   const choices=options(n)
   const group=el('div',null,'device-actions')
   for(const [name,fn] of choices.slice(0,2))group.append(button(name,fn,'link'))
   info.append(group)
   if(!record.current){
     const more=el('details',null,'danger-zone')
     more.append(el('summary','更多操作'))
     for(const [name,fn] of choices.slice(2))more.append(button(name,fn,name==='删除设备'?'danger':''))
     info.append(more)
   }
 }
 function edit(n,action){
   const rename=action==='rename'
   $('#info .device-form')?.remove()
   const form=el('form',null,'device-form'),input=el('input')
   form.dataset.id=n.id
   form.dataset.site=String(data.siteId)
   input.setAttribute('aria-label',rename?'设备名称':'设备备注')
   input.value=(rename?n.name:n.note)||''
   input.maxLength=rename?63:120
   input.required=rename
   input.placeholder=rename?'例如 home-pc':'例如 书房电脑'
   if(rename)input.pattern='[a-z0-9](?:[a-z0-9\\-]{0,61}[a-z0-9])?'
   const submit=el('button','保存','primary')
   form.append(input,el('small',rename?'使用小写字母、数字和中间的短横线。改名会影响私网域名。':'最多 120 个字符，同账号同步。清空后保存可移除备注。'),submit)
   form.onsubmit=e=>{e.preventDefault();save(n,action,input.value.trim())}
   const cancel=button('取消',()=>form.remove())
   cancel.type='button'
   form.append(cancel)
   form.onkeydown=e=>{if(e.key==='Escape'){e.stopPropagation();form.remove()}}
   $('#info').append(form)
   input.focus()
   input.select()
 }
 async function save(n,action,value){
   if(saving)return
   saving=true
   const controls=[...document.querySelectorAll('#content button:not(:disabled),#info button:not(:disabled)')]
   controls.forEach(b=>b.disabled=true)
   const result=await call({action,id:n.id,value,revision:n.revision})
   saving=false
   controls.forEach(b=>b.disabled=false)
   if(result.cancel)return
   if(view!=='home'){if(result.ok){await refresh();load()}return}
   if(result.error){notify(result.error);return}
   if(result.login)return authorize() // Keep the draft. Never replay a mutation.
   if($('#info .device-form')?.dataset.id===n.id)$('#info .device-form').remove()
   if(action==='delete'&&detailRef?.nodeId===n.id)hideDetails(false)
   notify(({rename:'名称已修改',note:'备注已保存',expire:'已使登录过期，请稍后刷新',delete:'设备已删除'})[action])
   await refresh();load()
 }
 async function authorize(){
   const r=await call({action:'authorize'})
   if(r.error)notify(r.error)
 }
 return {sync,clear,describe,authorize,options,list,merge,current,actions,status:()=>[writable,login,loading,!!hint.textContent]}
})()

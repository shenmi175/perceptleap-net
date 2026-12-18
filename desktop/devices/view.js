// Shares the renderer's safe DOM helpers. No authentication material in this process.
const manager=(()=>{
 const list=$('#inventory'),query=$('#managedQuery'),filter=$('#managedFilter')
 let rows=[],writable=false,serial=0,target,saving=false
 const call=command=>network.call('devices',command).catch(()=>({error:'设备服务暂不可用。'}))
 const date=s=>Date.parse(s)>0?new Date(s).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'暂无记录'
 function clear(){
   serial++;rows=[];target=null;writable=false
   query.value='';filter.value='all';list.replaceChildren()
   $('#managedCount').textContent='0';$('#manageHint').textContent=''
 }
 function empty(message,action){
   const box=el('div',null,'empty')
   box.append(icon('devices'),el('strong',message))
   if(action)box.append(action)
   list.replaceChildren(box)
 }
 function drawList(){
   const term=query.value.trim().toLowerCase()
   const matches=rows.filter(n=>(filter.value==='all'||n.online===(filter.value==='online'))&&
     [n.name,n.note,...n.addresses].join(' ').toLowerCase().includes(term))
   $('#managedCount').textContent=matches.length
   if(!matches.length)return empty(rows.length?'没有匹配的设备':'暂无个人设备')
   const titles=el('div',null,'titles grid')
   for(const text of ['设备名称 / 备注','网络地址','状态','最近在线','操作'])titles.append(el('span',text))
   list.replaceChildren(titles)
   for(const n of matches){
     const row=el('div',null,'grid'),name=el('div',null,'rowname'),info=el('div'),glyph=el('div',null,'glyph')
     glyph.append(icon(n.current?'laptop':'devices'))
     const title=el('strong',n.name)
     if(n.current)title.append(el('span',' · 本机','current'))
     info.append(title,el('small',n.local?'等待账号验证':n.note||'未添加备注'))
     info.title=n.name+'\n'+n.note
     name.append(glyph,info)
     const menu=button('•••',()=>actions(n),'more')
     menu.setAttribute('aria-label','管理 '+n.name)
     row.append(name,n.addresses.length?copy(n.addresses[0]):el('small','未分配'),
       el('span',n.online?'在线':'离线','badge'+(n.online?' online':'')),
       el('span',n.online?'现在':date(n.seen)),menu)
     list.append(row)
   }
 }
 function actions(n){
   panel(n.name+(n.current?' · 本机':''))
   content.append(el('p',n.local?'等待账号验证':n.note||'未添加备注'),el('span',n.addresses.join(' · ')),el('small','注册时间 '+date(n.created)+'　最近在线 '+(n.online?'现在':date(n.seen))))
   if(n.local){
     content.append(button('验证账号以编辑',()=>{
       modal.close()
       target=n.id
       if(rows.some(row=>!row.local))load()
       else authorize()
     },'primary'))
     return
   }
   const group=el('div',null,'device-actions')
   group.append(button('修改名称',()=>edit(n,'rename')),button('编辑备注',()=>edit(n,'note')))
   if(!n.current){
     const remove=button('删除设备',()=>save(n,'delete',n.name),'danger')
     remove.disabled=n.online
     group.append(button('使登录过期',()=>save(n,'expire',n.name)),remove)
     content.append(el('p',n.online?'在线设备需先断开或使登录过期，待状态刷新为离线后才能删除。':'删除后需要重新注册，私网地址可能变化。'))
   }
   if(!writable)for(const b of group.children)b.disabled=true
   content.append(group)
 }
 function edit(n,action){
   const rename=action==='rename'
   panel(rename?'修改设备名称':'编辑设备备注')
   const form=el('form',null,'device-form'),input=el('input')
   input.value=rename?n.name:n.note
   input.maxLength=rename?63:240
   input.required=rename
   input.placeholder=rename?'例如 home-pc':'例如 书房电脑'
   if(rename)input.pattern='[a-z0-9](?:[a-z0-9\\-]{0,61}[a-z0-9])?'
   const submit=el('button','保存','primary')
   form.append(input,el('small',rename?'使用小写字母、数字和中间的短横线。改名会影响私网域名。':'最多 120 个字符，同账号同步。清空后保存可移除备注。'),submit)
   form.onsubmit=e=>{e.preventDefault();save(n,action,input.value.trim())}
   content.append(form)
   input.select()
 }
 async function save(n,action,value){
   if(saving)return
   saving=true
   const controls=[...content.querySelectorAll('button:not(:disabled)')]
   controls.forEach(b=>b.disabled=true)
   const result=await call({action,id:n.id,value,revision:n.revision})
   saving=false
   controls.forEach(b=>b.disabled=false)
   if(result.cancel||view!=='devices')return
   if(result.error){notify(result.error);return}
   modal.close()
   notify(result.login?'会话已过期，请重新授权后重试。':({rename:'名称已修改',note:'备注已保存',expire:'已使登录过期，请稍后刷新',delete:'设备已删除'})[action])
   load();refresh()
 }
 async function authorize(){
   const r=await call({action:'authorize'})
   if(r.error)notify(r.error)
 }
 function localView(){
   writable=false
   rows=data.state==='Running'?[data.self,...(data.peers||[])].filter(n=>n?.nodeId).map(n=>({
     ...n,id:n.nodeId,current:n===data.self,local:true,addresses:n.addresses||[]
   })):[]
   if(rows.length)drawList()
 }
 async function load(id){
   if(typeof id==='string')target=id
   const attempt=++serial
   rows=[];$('#manageHint').textContent='';$('#managedCount').textContent='0'
   empty('正在获取个人设备…')
   localView()
   $('#manageHint').textContent='正在同步账号权限…'
   const r=await call({action:'list'})
   if(attempt!==serial||view!=='devices')return
   if(r.login){
     localView()
     if(!rows.length)empty('连接网络后可查看本机和同账号设备')
     $('#manageHint').textContent='当前为只读模式。修改设备或查看备注需要有效的账号会话。 '
     $('#manageHint').append(button('验证账号',authorize,'link'))
     return
   }
   if(!r.devices){
     $('#manageHint').textContent=r.error||'无法获取设备'
     if(!rows.length)empty('暂时无法同步',button('重试',()=>load()))
     return
   }
   rows=r.devices;writable=r.writable
   $('#manageHint').textContent=writable?'点击 ••• 修改名称、编辑备注或移除旧设备。':'只读模式 · 连接本机后可管理设备。'
   drawList()
   if(target&&!modal.open){
     const n=rows.find(n=>n.id===target)
     target=null
     if(n)actions(n)
     else notify('未找到对应的个人设备。')
   }
 }
 query.oninput=filter.onchange=()=>{if(rows.length)drawList()}
 return {load,clear}
})()

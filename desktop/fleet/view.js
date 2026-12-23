const fleet=(()=>{
 const text=(tag,value='',cls='')=>{
  const el=document.createElement(tag)
  el.className=cls;el.textContent=value
  return el
 }
 const button=(label,fn,cls='')=>{
  const b=text('button',label,cls);b.type='button';b.onclick=fn;return b
 }
 const time=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
 const labels={connected:'TCP 可达','dns-error':'解析失败',timeout:'连接超时',refused:'拒绝连接',unreachable:'不可达',unknown:'未检测'}
 let snapshot,epoch=0,loading=false,next=0
 function clear(){
  epoch++;snapshot=null;next=0
  if(document.getElementById('fleetEditor'))modal.close()
 }
 function merge(nodes){
  if(!snapshot)return nodes
  for(const s of snapshot.servers){
   const n=s.nodeId&&nodes.find(n=>n.nodeId===s.nodeId)
   if(n&&!n.role)continue
   const node={...n,name:s.name,role:'server',fleet:s,nodeId:s.nodeId||'pending-'+s.name,
    online:s.nodeId?s.online:null,remote:!n,addresses:s.ips,ip:s.ips[0]}
   if(n)nodes[nodes.indexOf(n)]=node
   else nodes.push(node)
  }
  return nodes
 }
 function label(s){
  if(s.pending)return s.until>Date.now()?'服务器 · 等待接入':'服务器 · 接入码过期'
  if(!s.seen)return '服务器 · 等待上报'
  if(!s.fresh)return '服务器 · '+s.services.length+' 个服务'
  const failed=s.services.filter(i=>i.tcp!=='connected').length
  return '服务器 · '+(failed?failed+' 个服务异常':s.services.length+' 个服务')
 }
 async function sync(force=false){
  if(loading||!force&&Date.now()<next||!data.self?.nodeId||document.hidden)return
  loading=true
  const version=epoch
  try{
   const r=await network.call('fleet',{op:'list',passive:true})
   if(version!==epoch)return
   next=Date.now()+(r?.servers?.length?30000:120000)
   if(r?.servers)snapshot=r
   else snapshot=null
   draw()
  }catch{if(version===epoch){snapshot=null;draw()}}
  finally{loading=false}
 }
 setInterval(()=>{if(view==='home'&&snapshot?.servers?.length&&!modal.open)sync()},15000)
 function editorFor(title){
  panel(title)
  const box=text('div')
  box.id='fleetEditor'
  content.append(box)
  return box
 }
 async function open(){
  const box=editorFor('接入服务器')
  box.textContent='正在读取管理权限…'
  const version=epoch
  const result=await network.call('fleet',{op:'list'}).catch(()=>null)
  if(!box.isConnected||version!==epoch)return
  if(!result?.servers){
   box.textContent=result?.login?'请先验证服务器管理权限。':result?.error||'请检查设备服务。'
   if(result?.login)box.append(button('验证账号',async()=>{
    const r=await network.call('fleet',{op:'list',login:true})
    if(box.isConnected&&r?.servers)open()
    else if(box.isConnected)box.textContent=r?.error||'未完成验证。'
   }))
   box.append(button('返回',()=>openPanel('addDevice'),'link'))
   return
  }
  snapshot=result;draw();box.replaceChildren()
  form(box)
 }
 function form(editor){
  const fields=text('div','','fields'),rows=text('div')
  function input(box,label,hint,type='text'){
   const wrap=text('label',label),field=text('input')
   field.type=type;field.placeholder=hint;field.autocomplete='off'
   if(type==='number'){field.min=1;field.max=65535}
   wrap.append(field);box.append(wrap);return field
  }
  const name=input(fields,'服务器名称','cloud-one'),net=input(fields,'Docker 网络','private-apps')
  function row(){
   const r=text('div','','service')
   input(r,'私网 TCP 端口','443','number')
   input(r,'容器别名','web')
   input(r,'容器端口','8443','number')
   r.append(button('移除',()=>r.remove(),'link'));rows.append(r)
  }
  row()
  const actions=text('div','','fleet-bar')
  actions.append(button('＋ 添加服务',()=>{if(rows.children.length<16)row()},'link'),text('h2'),button('返回',()=>openPanel('addDevice')),
   button('生成接入码',()=>{
    const routes=[...rows.children].map(r=>{
     const [port,alias,dest]=[...r.querySelectorAll('input')].map(i=>i.value.trim())
     return port+'='+alias+':'+dest
    }).join(',')
    run({op:'issue',name:name.value.trim(),network:net.value.trim(),routes})
   },'primary'))
  editor.append(text('p','Linux amd64 · 需安装 Docker 和 Compose v2。网络不存在时自动创建。只接入节点可移除服务行。'),fields,rows,actions)
  name.focus()
 }
 function authorize(s,item){
  const box=editorFor('端口授权 · TCP '+item.port)
  const fields=text('div','','fleet-devices'),revision=snapshot.revision
  for(const d of snapshot.devices){
   const l=text('label'),cb=text('input')
   cb.type='checkbox';cb.value=d.id;cb.checked=item.ids.includes(d.id)
   cb.disabled=!s.fresh&&!cb.checked
   l.append(cb,' '+d.name+' · '+d.ips[0]);fields.append(l)
  }
  box.append(text('strong',s.name+' → '+item.target),text('p','勾选允许访问的设备。取消勾选会撤销专属授权，其他策略仍然有效。'+(!s.fresh?' 上报过期时只能撤销。':'')),fields,
   button('保存授权',()=>run({op:'grant',name:s.name,revision,port:item.port,
    ids:[...fields.querySelectorAll(':checked')].map(i=>i.value)}),'primary'))
 }
 function details(info,s){
  const box=text('div','','fleet-services')
  box.append(text('strong','服务器服务 · '+s.services.length),text('small',s.pending?'接入码有效至 '+time(s.until):!s.seen?'等待 Agent 首次上报':(s.fresh?'后端 TCP 检测':'上报已过期')+' · '+new Date(s.seen).toLocaleString()))
  for(const item of s.services){
   const row=text('div','','fleet-route')
   row.append(text('strong','TCP '+item.port+' → '+item.target),text('small',labels[item.tcp],item.tcp==='connected'?'ok':'warn'))
   if(!s.locked)row.append(button(item.ids.length+' 台 · 端口授权',()=>authorize(s,item),'link'))
   box.append(row)
  }
  if(s.pending){
   if(s.canCopy&&s.until>Date.now()){
    box.append(text('p','已安装？在安装目录执行 ./serverctl join，粘贴接入码后按 Enter。输入时不显示字符。'),
      button('重新复制接入码',()=>run({op:'copyCode',name:s.name}),'primary'))
   }else box.append(text('small',s.until<=Date.now()?'接入码已过期，可用原名称和配置重新申请。':'当前会话没有接入码。可取消待接入记录，再按原配置生成新码。'))
   box.append(button('取消接入',()=>run({op:'cancel',name:s.name}),'link'))
  }
  else if(s.locked&&s.seen)box.append(text('small','请核对节点和访问策略，暂时无法编辑。'))
  info.append(box)
 }
 async function run(cmd){
  const box=document.getElementById('fleetEditor'),version=epoch
  if(box)box.inert=true
  try{
   const r=await network.call('fleet',cmd)
   if(version!==epoch||r?.cancel)return
   if(!r?.ok){notify(r?.error||'未完成操作，请刷新。');return}
   if(cmd.op==='copyCommand')return notify('启动命令已复制，不含接入码。')
   if(cmd.op==='copyCode')return notify('已复制接入码（isl1- 开头），请在服务器提示处粘贴并按 Enter。')
   if(cmd.op==='issue'&&box.isConnected){
    const tabs=text('div','','fleet-bar'),actions=text('div','','fleet-bar')
    const help=text('p'),command=text('code'),next=text('p')
    let mode
    const choose=(key,b,hint)=>{
     mode=key
     for(const t of tabs.children)t.setAttribute('aria-pressed',String(t===b))
     help.textContent=hint
     command.textContent=r.commands[key]
     next.textContent=(key==='compose'?'核对配置后执行 ./serverctl join。':'')+'出现 IsletLink code 提示时请粘贴接入码（输入不显示）并按 Enter。有效至 '+time(r.until)+'。'
    }
    for(const [key,title,hint] of [
     ['online','在线安装','在服务器以 root 执行，自动从 GitHub 下载并核验 Agent 0.4.2。'],
     ['offline','离线安装','上传并解压 Agent 0.4.2，在解压目录以 root 执行。'],
     ['compose','Compose','在 Agent 0.4.2 解压目录以 root 执行，先导入镜像并预览配置。']
    ]){
     const b=button(title,()=>choose(key,b,hint))
     tabs.append(b)
    }
    actions.append(button('复制安装命令',()=>run({op:'copyCommand',name:cmd.name,mode})),
     button('复制接入码',()=>run({op:'copyCode',name:cmd.name}),'primary'),button('完成',()=>{modal.close();sync(true)}))
    box.replaceChildren(tabs,help,command,next,actions)
    choose('online',tabs.firstChild,'在服务器以 root 执行，自动从 GitHub 下载并核验 Agent 0.4.2。')
   }else if(box?.isConnected)modal.close()
   await sync(true)
  }catch{notify('读取失败，请稍后刷新。')}
  finally{if(box)box.inert=false}
 }
 return {clear,merge,label,details,open,sync}
})()

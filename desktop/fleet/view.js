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
 const entry=document.getElementById('accessMatrix')
 entry.onclick=()=>matrix()
 const protocol=i=>(i.proto||'tcp').toUpperCase()
 let snapshot,epoch=0,loading=false,next=0
 function clear(){
  epoch++;entry.hidden=true;snapshot=null;next=0
  if(document.getElementById('fleetEditor'))modal.close()
 }
 function merge(nodes){
  if(!snapshot)return nodes
  for(const s of snapshot.servers){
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
  if(s.pending)return s.until>Date.now()?'服务器 · 等待接入':'服务器 · 配对过期'
  if(!s.seen)return '服务器 · 等待上报'
  if(s.native)return 'Linux 服务器 · '+(s.fresh?'原生网卡':'上报已过期')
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
  finally{entry.hidden=!snapshot?.groups;loading=false}
 }
 setInterval(()=>{if(view==='home'&&snapshot?.servers?.length&&!modal.open)sync()},15000)
 function groupEditor(g){
  const box=editorFor(g?'编辑分组':'新建设备分组'),revision=snapshot.revision
  const label=text('input')
  label.placeholder='分组名称';label.maxLength=32;label.value=g?.label||''
  label.setAttribute('aria-label','分组名称')
  const fields=text('div','','fleet-devices')
  for(const d of snapshot.devices){
   const row=text('label'),cb=text('input')
   cb.type='checkbox';cb.value=d.id;cb.checked=!!g?.ids.includes(d.id)
   row.append(cb,d.name+' · '+d.ips[0]);fields.append(row)
  }
  box.append(label,fields)
  if(g?.rules.length){
   box.append(text('strong','以下授权将随成员同步，删除分组会撤销这些规则'))
   for(const r of g.rules)box.append(text('small',r.server+' · '+(r.reverse?'服务器发起':'设备发起')+' · '+protocol(r)+' '+r.port))
  }
  const actions=text('div','','actions')
  const payload={revision,group:g?.id,count:g?.rules.length||0}
  actions.append(button('返回',()=>matrix(),'link'))
  if(g)actions.append(button('删除分组',()=>run({...payload,op:'ungroup',label:g.label}),'link'))
  actions.append(button('保存分组',()=>{
   const ids=[...fields.querySelectorAll(':checked')].map(cb=>cb.value)
   if(!label.value.trim()||!ids.length)return notify('请输入分组名称并选择设备。')
   run({...payload,op:'group',label:label.value.trim(),ids})
  },'primary'))
  box.append(actions)
 }
 function matrix(){
  const box=editorFor('访问策略')
  box.className='access-matrix'
  const head=text('div','','line')
  head.append(text('strong','设备分组'),button('新建分组',()=>groupEditor(),'link'))
  box.append(head)
  const groups=text('div','','actions')
  for(const g of snapshot.groups)groups.append(button(g.label+' · '+g.ids.length,()=>groupEditor(g)))
  if(!snapshot.groups.length)groups.append(text('small','分组可复用，成员变更会同步到关联端口。'))
  box.append(groups)
  const tools=text('div','','actions'),filter=text('select')
  filter.setAttribute('aria-label','筛选服务器')
  filter.add(new Option('全部服务器',''))
  for(const s of snapshot.servers)if(s.nodeId)filter.add(new Option(s.display||s.name,s.name))
  tools.append(filter)
  const wrap=text('div','','access-grid')
  box.append(tools,wrap,text('small','✓ 指定设备或分组　全 同账号继承　— 无此项授权。仅显示屿连管理的规则，实际可达性请单独检测。'))
  function paint(){
   const table=text('table'),header=text('tr')
   header.append(text('th','服务器 / 端口'))
   for(const d of snapshot.devices){
    const th=text('th',d.name);th.title=d.ips.join(' · ');header.append(th)
   }
   table.append(header)
   tools.replaceChildren(filter)
   for(const s of snapshot.servers){
    if(!s.nodeId||filter.value&&filter.value!==s.name)continue
    if(filter.value&&s.native&&s.fresh&&!s.locked){
     tools.append(button('访问服务器',()=>authorize(s),'link'),button('反向访问',()=>authorize(s,null,true),'link'))
    }
    if(s.locked){
     const tr=text('tr'),td=text('td',(s.display||s.name)+' · 策略待核对')
     td.colSpan=header.children.length;tr.append(td);table.append(tr);continue
    }
    for(const reverse of [false,true])for(const item of reverse?s.outbound||[]:s.services){
     const tr=text('tr'),th=text('th'),edit=()=>authorize(s,item,reverse)
     th.append(button((s.display||s.name)+' · '+protocol(item)+' '+item.port,edit,'link'))
     const g=snapshot.groups.find(g=>g.id===item.group)
     th.append(text('small',(reverse?'服务器 → 设备':'设备 → 服务器')+(g?' · '+g.label:'')))
     tr.append(th)
     for(const d of snapshot.devices){
      const allowed=item.account?snapshot.mine.includes(d.id):item.ids.includes(d.id)
      const cell=text('td',allowed?item.account?'全':'✓':'—',allowed?'allowed':'')
      cell.title=d.name+(allowed?' · 已授权':' · 无此项授权')
      tr.append(cell)
     }
     table.append(tr)
    }
   }
   wrap.replaceChildren(table.children.length===1?text('p','暂无规则。选择一台服务器添加授权。'):table)
  }
  filter.onchange=paint;paint()
 }
 function editorFor(title){
  panel(title)
  const box=text('div')
  box.id='fleetEditor'
  content.append(box)
  return box
 }
 function editServer(s,op){
  const box=editorFor(op==='note'?'编辑备注':'更改私网名称')
  const input=text('input'),revision=snapshot.revision
  input.value=op==='note'?s.note||'':s.display||s.name
  input.maxLength=op==='note'?120:47
  input.setAttribute('aria-label',op==='note'?'服务器备注':'私网名称')
  if(op==='rename'){
   input.required=true
   input.pattern='[a-z](?:[a-z0-9\\-]{0,45}[a-z0-9])?'
   box.append(text('p','以小写字母开头，可用数字和连字符。修改后私网域名会变化，Agent 注册标识保持不变。'))
  }
  box.append(input,button('保存',()=>{
   if(input.reportValidity())run({op,revision,name:s.name,nodeId:s.nodeId,value:input.value.trim()})
  },'primary'))
  input.focus()
 }
 function authorize(s,item,reverse=false){
  const box=editorFor(item?'端口授权 · '+protocol(item)+' '+item.port:'新增端口授权')
  const proto=text('select')
  proto.setAttribute('aria-label','传输协议')
  for(const key of ['tcp','udp'])proto.add(new Option(key.toUpperCase(),key))
  proto.value=item?.proto||'tcp'
  if(!item&&s.native&&snapshot.groups)box.append(proto)
  box.append(text('strong',reverse?(s.display||s.name)+' → 个人设备':'个人设备 → '+(s.display||s.name)))
  let port
  if(!item){
   port=text('input');port.type='number';port.min='1';port.max='65535';port.required=true
   port.placeholder=reverse?'个人设备端口':'宿主机端口';port.setAttribute('aria-label',port.placeholder)
   box.append(port)
   item={target:'宿主机',ids:[]}
  }
  const fields=text('div','','fleet-devices'),revision=snapshot.revision
  const inherit=text('input')
  inherit.type='checkbox';inherit.checked=!!item.account
  if(!reverse&&(snapshot.canInherit||item.account)){
   const label=text('label')
   label.append(inherit,' 同账号全部个人设备（含后续加入）')
   inherit.disabled=!s.fresh&&!item.account
   inherit.onchange=()=>{fields.hidden=inherit.checked}
   inherit.onchange()
   box.append(label)
  }
  const select=text('select')
  select.setAttribute('aria-label','授权分组')
  select.add(new Option('指定设备',''))
  for(const g of snapshot.groups||[])select.add(new Option(g.label+' · '+g.ids.length+' 台',g.id))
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
  box.append(text('p',(reverse?'选择服务器可以访问的目标设备和端口。':'选择可以访问此服务器的设备。')+'清空后保存可撤销此项授权。'+(!s.fresh?' 上报过期时只能撤销。':'')),fields,
   button('保存授权',()=>{
    if(proto.value==='udp'&&!snapshot.groups)return notify('请先升级设备服务。')
    if(port&&!port.reportValidity())return
    if(port&&(reverse?s.outbound||[]:s.services).some(i=>i.port===port.valueAsNumber&&(i.proto||'tcp')===proto.value))return notify('该端口已有授权，请在列表中编辑。')
    if(port&&!inherit.checked&&!select.value&&!fields.querySelector(':checked'))return notify('请选择允许访问的设备。')
    return run({op:'grant',name:s.name,revision,port:port?port.valueAsNumber:item.port,
    reverse,proto:proto.value,group:inherit.checked?'':select.value,label:select.selectedOptions[0]?.textContent,
    account:inherit.checked,ids:inherit.checked||select.value?[]:[...fields.querySelectorAll(':checked')].map(i=>i.value)})},'primary'))
 }
 function details(info,s){
  const box=text('div','','fleet-services')
  if(s.agentVersion)box.append(text('small','Agent '+s.agentVersion.version+' · 自动更新'+(s.agentVersion.auto?'已启用':'未启用')))
  if(s.nodeId&&!s.pending&&s.display){
   const tools=text('div','','fleet-actions')
   tools.append(button('改名',()=>editServer(s,'rename'),'link'),button('备注',()=>editServer(s,'note'),'link'))
   if(!s.locked)tools.append(button('移除',()=>run({op:'remove',name:s.name,nodeId:s.nodeId,value:s.display,revision:snapshot.revision}),'link danger'))
   box.append(tools)
  }
  box.append(text('strong',(s.native?'访问服务器 · ':'服务器服务 · ')+s.services.length),text('small',s.pending?'等待 Agent 领取授权，有效至 '+time(s.until):!s.seen?'等待 Agent 首次上报':(s.fresh?(s.native?'原生网卡 · 最近上报':'后端 TCP 检测'):'上报已过期')+' · '+new Date(s.seen).toLocaleString()))
  if(s.native&&!s.locked&&s.fresh)box.append(button('授权端口',()=>authorize(s),'link'))
  for(const item of s.services){
   const row=text('div','','fleet-route')
   row.append(text('strong',protocol(item)+' '+item.port+' → '+item.target),text('small',s.native?'已授权':labels[item.tcp],s.native||item.tcp==='connected'?'ok':'warn'))
   if(!s.locked)row.append(button(item.account?'同账号 · 含新设备':item.group?snapshot.groups.find(g=>g.id===item.group)?.label:item.ids.length+' 台 · 端口授权',()=>authorize(s,item),'link'))
   box.append(row)
  }
  if(s.native&&s.outbound){
   box.append(text('strong','服务器访问个人设备 · '+s.outbound.length,'fleet-direction'))
   if(!s.locked&&s.fresh)box.append(button('授权反向访问',()=>authorize(s,null,true),'link'))
   for(const item of s.outbound){
    const row=text('div','','fleet-route')
    row.append(text('strong',protocol(item)+' '+item.port+' → 个人设备'))
    if(!s.locked)row.append(button(item.group?snapshot.groups.find(g=>g.id===item.group)?.label:item.ids.length+' 台 · 端口授权',()=>authorize(s,item,true),'link'))
    box.append(row)
   }
  }
  if(s.pending){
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
   if(box?.isConnected)modal.close()
   await sync(true)
   if((cmd.op==='group'||cmd.op==='ungroup')&&snapshot?.groups)matrix()
   notify(cmd.op==='remove'?'已移除服务器':cmd.op==='grant'?'授权已更新':'已保存')
  }catch{notify('读取失败，请稍后刷新。')}
  finally{if(box)box.inert=false}
 }
 return {clear,merge,label,details,sync}
})()

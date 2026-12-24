const $=s=>document.querySelector(s)
const paths={
 overview:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 direct:'M3 9h17l-4-4M21 15H4l4 4',
 relay:'M9 6h6M6 9v6M18 9v6M9 18h6M3 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 6a3 3 0 1 0 6 0 3 3 0 1 0-6 0M3 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0M15 18a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
 offline:'M3 3l18 18M8 4h11v11M15 17H5V8M2 20h20',
 pulse:'M2 12h5l3-8 4 16 3-8h5',
 check:'M4 12l5 5L20 6',
 settings:'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
 network:'M12 4 3 19h18L12 4ZM9 4a3 3 0 1 0 6 0 3 3 0 1 0-6 0M1 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0M19 19a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
 devices:'M12 17H2V4h17v4M5 21h7M9 17v4M15 10h7v11h-7z',
 laptop:'M5 16V5h14v11M2 19h20l-2-3H4l-2 3Z',
 plus:'M12 5v14M5 12h14',shield:'M12 2 3 6v5q0 7 9 11 9-4 9-11V6zM8 12l3 3 5-6',
 server:'M3 3h18v7H3zM3 14h18v7H3zM7 6h1M7 17h1',
 refresh:'M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6M4 14a8 8 0 0 0 14 3l3-3m0 6v-6h-6',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
 copy:'M8 8h13v13H8zM4 16H3V3h13v1',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2l-2 2v1M12 17v.3',
 phone:'M6 2h12v20H6zM11 19h2'
}
function el(tag,text,cls){
 const n=document.createElement(tag)
 if(text!=null)n.textContent=text
 if(cls)n.className=cls
 return n
}
function icon(key){
 const i=el('i')
 i.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>'
 return i
}
document.querySelectorAll('[data-icon]').forEach(i=>i.replaceWith(icon(i.dataset.icon)))
function button(text,fn,cls){
 const b=el('button',text,cls)
 b.onclick=fn
 return b
}
const modal=$('dialog'),content=$('#content')
let refreshing=false,queued=false,windows=false,detailRef
let data={},view='home',busy=false,timer,serial=0
function notify(text){
 clearTimeout(timer)
 if(modal.open){
   content.querySelector('.feedback')?.remove()
   content.append(el('div',text,'feedback'))
 }else{
   $('#toast').hidden=false
   $('#toast').textContent=text
   timer=setTimeout(()=>$('#toast').hidden=true,4500)
 }
}
function copy(text,label=text,cls='ip'){
 const b=button(label,async e=>{
   e.stopPropagation()
   const r=await network.call('copy',text)
   if(!r.ok)return notify(r.error)
   copied(b,text)
   const parent=b.closest('.peer')
   if(parent)shortcuts.touch(manager.current(parent.dataset.id))

 },cls)
 if(cls==='ip'){b.append(icon('copy'));b.setAttribute('aria-label','复制 '+text)}
 return b
}
const labels={NoState:'网络服务启动中',Running:'已连接',Stopped:'已断开',Starting:'正在连接',NeedsLogin:'未连接',Foreign:'已有其他网络',NeedsMachineAuth:'等待批准'}
let rotationInfo,rotationOwner,peerSignature
function showRotation(r){
 rotationInfo=r
 rotationOwner=data.self?.nodeId
 drawExpiry()
}
function drawExpiry(){
 if(view!=='settings'||($('#identity').hidden&&$('#servers').hidden))return
 const now=Date.now()
 const format=at=>new Date(at).toLocaleString('zh-CN',{hour12:false})
 function display(value,label,badge){
   const d=lifetime.deadline(value,now)
   label.textContent=d?format(d.at)+' 到期':'未获取到期时间'
   badge.textContent=d?.text||''
   badge.dataset.tone=d?.tone||''
 }
 display(manager.merge(data.self||{}).expiry,$('#nodeExpiry'),$('#nodeRemaining'))
 const row=$('#rotationRow')
 row.hidden=rotationOwner!==data.self?.nodeId||!rotationInfo||data.state!=='Running'
 $('#siteAdmin').hidden=row.hidden
 if(!row.hidden){
   display(rotationInfo.expiresAt*1000,$('#rotationState'),$('#rotationRemaining'))
   const health=$('#rotationHealth')
   health.textContent=lifetime.rotationHealth(rotationInfo,now)+(rotationInfo.checkedAt?' · 上次检查 '+format(rotationInfo.checkedAt*1000):'')
   health.dataset.tone=rotationInfo.state==='failed'||!rotationInfo.checkedAt||now-rotationInfo.checkedAt*1000>172800000?'expired':''
 }
 const peers=manager.list().filter(n=>!n.role&&n.expiry).sort((a,b)=>a.expiry-b.expiry)
 const signature=JSON.stringify(peers.map(n=>[n.name,n.expiry,lifetime.deadline(n.expiry,now)?.text]))
 if(signature===peerSignature)return
 peerSignature=signature
 $('#peerExpiry').hidden=!peers.length
 $('#peerExpiry summary').textContent='其他个人设备（'+peers.length+'）'
 $('#peerDeadlines').replaceChildren(...peers.map(n=>{
   const line=el('div'),name=el('span',n.name),date=el('small'),badge=el('strong')
   display(n.expiry,date,badge)
   name.append(date)
   line.append(name,badge)
   return line
 }))
}
setInterval(drawExpiry,60000)
let backupSync
function syncSettings(){
 if(view!=='settings'||document.hidden)return
 if(!$('#identity').hidden){pairView.status();showSessions()}
 if(!$('#servers').hidden){pairView.status();backupSync?.()}
}
network.onSync(syncSettings)
function diagnostics(){
 const box=$('#events')
 const entries=settingsView.events(groupedEvents(data.events||[]))
 box.replaceChildren(...entries.map(({event,at,elapsed})=>{
   const row=el('li')
   row.append(el('time',new Date(at).toLocaleTimeString('zh-CN',{hour12:false})),el('span',event))
   if(elapsed!=null)row.append(el('small','+'+(elapsed/1000).toFixed(1)+' 秒'))
   return row
 }))
 if(!entries.length)box.append(el('li',$('#eventFilter').value==='problem'?'近期没有异常记录':'暂无匹配记录'))
 const tray=$('#keepTray').checked?'':'关闭窗口会退出桌面，后台服务继续运行。'
 $('#trayBehavior').textContent=tray
}

$('#diagnose').onclick=()=>networkHealth.open()
$('#exportReport').onclick=async()=>{
 const r=await network.call('exportReport')
 if(!r.cancel)notify(r.ok?'已保存脱敏诊断报告':r.error||'保存失败')
}
// Keep action nodes and keyboard focus across peer, event and traffic updates.
let localActionsKey='',switching=''
function renderLocalActions(self,health){
 const step=$('#step'),auth=!!data.auth
 const key=JSON.stringify([data.siteId,self.nodeId,self.ip,data.state,auth,health.text,data.error])
 if(localActionsKey===key)return
 localActionsKey=key
 const actions=document.createDocumentFragment()
 const info=()=>{if(data.self)details(data.self)}
 if(data.state==='Running'){
   if(self.ip){
     const ip=copy(self.ip)
     ip.title=self.ip
     ip.firstChild.replaceWith(el('span',self.ip))
     actions.append(ip)
   }else actions.append(el('span','等待分配'))
   actions.append(button('本机详情',info,'link'))
   if(health.text){
     const line=el('div',null,'healthMessage')
     line.title=health.text
     line.append(el('p',health.text),button('查看详情',networkHealth.open,'link'))
     actions.append(line)
   }
 }else if(auth||data.state==='NeedsLogin'){
   if(auth)actions.append(button('继续登录',()=>perform('login'),'primary'))
   else actions.append(button('加入网络',pairView.retry,'primary'))
   if(auth)actions.append(button('复制登录链接',()=>perform('copyLogin'),'link'))
 }else if(data.state==='Stopped'||data.state==='Starting'){
   const starting=data.state==='Starting'
   actions.append(button(starting?'停止连接':'重新连接',()=>$('#toggle').click(),'link'))
   if(self.nodeId)actions.append(button('本机详情',info,'link'))
 }else{
   const reason=data.error||(data.state==='Foreign'?'请先检查已有的网络账户。':'正在同步连接状态…')
   const message=el('p',reason)
   message.title=reason
   actions.append(message)
 }
 step.replaceChildren(actions)
}
function draw(){
 const on=data.state==='Running',self=data.self||{},auth=data.auth
 const state=$('#state'),toggle=$('#toggle')
 drawExpiry()
 const health=networkHealth.model(data,automation.saved())
 const label=switching||(auth?'等待确认设备':on?health.state:labels[data.state]||'引擎不可用')
 if(state.textContent!==label)state.textContent=label
 $('#dns').checked=!!data.dnsEnabled
 $('#unattended').checked=!!data.unattended
 for(const key of ['dns','unattended'])$('#'+key).disabled=busy||!on
 $('#backgroundStatus').textContent=windows?(data.unattended?'已启用无人值守，退出桌面或注销后仍可组网。':'当前连接依赖 Windows 用户会话。退出桌面或注销可能断开组网。'):'Ubuntu 系统服务独立运行，退出桌面或注销后仍可组网。'
 diagnostics()
 const tone=auth?'wait':health.fixing?'repairing':health.title?'wait':on?'online':''
 if(state.className!==tone)state.className=tone
 $('#healthHint').textContent=health.text||state.textContent
 networkHealth.show(data,automation.saved())
 const name=manager.merge(self).name||'本机'
 if($('#device').textContent!==name)$('#device').textContent=name
 $('#accountName').textContent=data.account?data.account+' · '+state.textContent:'尚未绑定账号'
 $('#profile span').textContent=data.account||'账号'
 $('#profile').title=data.account?'本机组网账号 · '+data.account+' · '+$('#serverName').textContent:'账号与安全'
 manager.describe()
 const system=['本机',self.os].filter(Boolean).join(' · ')
 if($('#system').textContent!==system)$('#system').textContent=system
 if(toggle.getAttribute('aria-checked')!==String(on))toggle.setAttribute('aria-checked',String(on))
 toggle.disabled=busy||!['Running','NeedsLogin','Stopped','Starting'].includes(data.state)
 toggle.title=on||data.state==='Starting'?'断开连接':'连接网络'
 renderLocalActions(self,health)
 $('#joined')?.update()
 const current=detailRef?.siteId===data.siteId&&manager.current(detailRef?.nodeId)
 if(current)details(current,true)
 else{
   hideDetails(false)
   $('#info').replaceChildren(el('p','连接后可查看设备地址、状态和 DNS。','empty'))
 }
 if(view==='home')devices()
 else if(view==='overview')overview.draw()
}
function presence(n){return n.online==null?'待确认':n.online?'在线':'离线'}
$('#resetFilter').onclick=()=>{
 $('#scope').value=$('#filter').value='all';$('#order').value='online';shortcuts.sort();devices()
 $('#filterMenu').hidePopover();$('#filterButton').focus()
}
let listKey=''
function devices(){
 const list=$('#list')
 const focused=document.activeElement.closest('.peer')?.dataset.id
 const focusKind=['ip','more','pin'].find(k=>document.activeElement.classList.contains(k))
 shortcuts.sync()
 queueMicrotask(automation.context)
 const query=$('#find').value.trim().toLowerCase(),filter=$('#filter').value
 const all=manager.list()
 $('#scope').hidden=!all.some(n=>n.role)
 if($('#scope').hidden)$('#scope').value='all'
 const scope=$('#scope').value
 const selected=[$('#scope'),$('#order'),$('#filter')].filter(s=>s.selectedIndex>0)
 $('#filterButton').textContent=selected.length?'筛选 · '+selected.length:'筛选'
 $('#filterButton').setAttribute('aria-expanded',String($('#filterMenu').matches(':popover-open')))
 $('#filterButton').title=selected.map(s=>s.selectedOptions[0].textContent).join(' · ')||'筛选与排序'
 $('#resetFilter').hidden=!selected.length
 const peers=all.filter(n=>($('#order').value!=='pins'||shortcuts.pinned(n))&&(scope==='all'||(scope==='server'?n.role==='server':(scope==='shared')===!!n.role))&&[n.name,n.note,...(n.addresses||[]),n.os,n.dns,n.nodeId].join(' ').toLowerCase().includes(query)&&
    (filter==='all'||(filter==='unknown'?n.online==null:n.online===(filter==='online')))).sort(shortcuts.rank)
 // A filtered-out record must never remain an actionable selection.
 if(detailRef&&detailRef.nodeId!==data.self?.nodeId&&!peers.some(n=>n.nodeId===detailRef.nodeId))hideDetails(false)
 // Polling updates counters and events independently of the visible inventory.
 const key=JSON.stringify([data.siteId,data.account,data.self?.nodeId,data.state,data.auth,all.length,
   peers.map(n=>[n,shortcuts.pinned(n),manager.pending(n),shortcuts.activity(n)])])
 if(key===listKey)return
 listKey=key
 if(quick.matches(':popover-open'))quick.hidePopover()
 $('#count').textContent=peers.length
 list.replaceChildren()
 for(const n of peers){
   const row=el('div',null,'peer'),name=button('',()=>details(n),'rowname')
   const glyph=el('div',null,'glyph')
   glyph.append(icon(n.role?'server':/android|ios/i.test(n.os)?'phone':'laptop'))
   const title=el('div')
   title.append(el('strong',n.name),el('small',n.fleet?fleet.label(n.fleet):n.role?roleLabels[n.role]:n.note||n.os||'个人设备'))
   const activity=n.fleet&&n.remote?"":shortcuts.activity(n)
   if(activity)title.querySelector('small').append(el('span',' · '+activity,'activity'))
   name.append(glyph,title)
   row.dataset.id=n.nodeId||''
   if(manager.pending(n))title.append(el('small','未保存草稿','draft-mark'))
   name.setAttribute('aria-pressed',String(!!n.nodeId&&detailRef?.nodeId===n.nodeId))
   const ip=n.ip||n.addresses?.[0]
   row.append(name,el('span',presence(n),'badge'+(n.online?' online':'')),ip?copy(ip):el('small','未分配'),shortcuts.star(n))
   attachActions(row,n)
   row.onclick=e=>{if(!e.target.closest('button'))details(n)}
   list.append(row)
   if(focused&&focused===n.nodeId)row.querySelector(focusKind?'.'+focusKind:'.rowname')?.focus({preventScroll:true})
 }
 if(peers.length)return
 const box=el('div',null,'empty')
 const disconnected=data.state!=='Running'
 box.append(icon('devices'),el('strong',all.length?'未找到匹配设备':disconnected?'连接后查看设备':'还没有其他设备'))
 if(disconnected)box.append(el('p',data.auth?'完成登录并确认设备后自动刷新。':'加入网络后，可查看在线状态和复制 IP。'))

 if(all.length)box.append(button('清除筛选',()=>{
   $('#scope').value=$('#filter').value='all';$('#order').value='online';$('#find').value='';devices();$('#find').focus()
 },'link'))
 else if(!disconnected)box.append(button('添加第一台设备',()=>openPanel('addDevice'),'primary'))
 list.append(box)
}
let continueLogin=false,continuePair=false
async function refresh(snapshot){
 if(busy){queued=true;return}
 if(refreshing){queued=true;return}
 refreshing=true
 const id=++serial
 const {traffic,automation:meta,...next}=snapshot&&snapshot.snapshot||await network.call('status').catch(()=>({error:'无法读取网络状态'}))
 refreshing=false
 if(queued){queued=false;queueMicrotask(refresh)}
 if(id!==serial||busy)return
 const before=networkHealth.model(data,automation.saved())
 const updated=automation.sample(meta)
 settingsView.status(meta||{},next)
 const healthChanged=JSON.stringify(before)!==JSON.stringify(networkHealth.model(next,meta))
 annotatePaths(next,meta)
 if(next.events)next.events=pathEvents(next.events)
 overview.sample(next,traffic,meta)
 queueMicrotask(automation.context)
 $('#deviceStamp').textContent=next.error?'读取失败':next.state==='Running'&&next.stale?'等待网络恢复':''
 $('#refresh').title='上次读取 '+new Date().toLocaleTimeString()
 if(healthChanged||JSON.stringify(next)!==JSON.stringify(data)){
   const changedIdentity=['siteId','account'].some(k=>data[k]!==next[k])||data.self?.nodeId!==next.self?.nodeId
   const changedOwner=changedIdentity||data.state!==next.state
   data=next
   if(changedIdentity){fleet.clear();commands.close();backupSync?.clear();if(view==='settings'&&!$('#servers').hidden)backupSync?.()}
   if(changedOwner){
     pairView.invalidate();showSessions(true)
     if(view==='settings'&&!$('#identity').hidden)pairView.status()
   }
   manager.sync(false,updated)
   draw()
 }else{networkHealth.show(data,meta);manager.sync(false,updated);reach.repaint();if(view==='overview')overview.draw()}
 if(continuePair&&['NeedsLogin','Stopped','Running'].includes(data.state)){
   continuePair=false
   if(data.state!=='Running')pairView.attach()
 }
 if(continueLogin&&['Running','Stopped','NeedsLogin'].includes(data.state)){
   continueLogin=false
   if(data.state==='NeedsLogin'||(data.state==='Stopped'&&!data.siteId))perform('login')
 }
}
function section(key){
 for(const b of document.querySelectorAll('[data-section]')){
   const selected=b.dataset.section===key
   b.setAttribute('aria-pressed',String(selected))
   $('#'+b.dataset.section).hidden=!selected
 }
 $('.settings-body').scrollTop=0
 if(key==='identity'||key==='servers')drawExpiry()
 syncSettings()
}
document.querySelectorAll('[data-section]').forEach(b=>b.onclick=()=>section(b.dataset.section))
function page(key){
 $('#toast').hidden=true
 if(key!=='overview'){$('#healthDetails').hidePopover();$('#eventHistory').hidePopover();overview.leave()}
 view=key
 $('#overview').hidden=key!=='overview'
 $('#settings').hidden=key!=='settings'
 $('#workspace').hidden=key!=='home'
 document.querySelectorAll('[data-page]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.page===key)))
 if(key==='home'){devices();if(data.state)refresh()}
 else if(key==='overview'){overview.draw();refresh()}
 else if(!$('#profile').hidden){drawExpiry();syncSettings()}
 queueMicrotask(automation.context)
}
async function perform(op,value){
 if(busy)return
 busy=true;serial++
 const buttons=[...document.querySelectorAll('#toggle:not(:disabled),#step button:not(:disabled),#clearIdentity:not(:disabled),#uninstall:not(:disabled),#content button:not(:disabled),#healthLogin:not(:disabled)')]
 $('#card').setAttribute('aria-busy','true')
 buttons.forEach(b=>b.disabled=true)
 if(['connect','disconnect'].includes(op)){switching=op==='connect'?'正在连接':'正在断开';$('#state').textContent=switching}
 else notify(op==='login'?'正在获取登录链接…':'正在处理，请稍候…')
 const r=await network.call(op,value).catch(()=>({error:'操作失败，请重试。'}))
 switching=''
 $('#card').removeAttribute('aria-busy')
 buttons.forEach(b=>b.disabled=false)
 busy=false
 content.querySelector('.feedback')?.remove()
 $('#toast').hidden=true
 if(r.cancel){if(queued)await refresh();draw();return}
 if(op==='uninstall'&&!r.error)return
 if(r.error){notify(r.error);await refresh();draw();return}
 if(op==='clearIdentity'){fleet.clear();backupSync?.clear();manager.clear();manager.sync();draw();showSessions(true);pairView.invalidate();pairView.status()}
 if(op==='copyLogin'){notify('已复制登录链接，请在本机浏览器打开，勿转发。');return}
 modal.close()
 if(!['connect','disconnect'].includes(op))notify(({clearIdentity:'已清除应用内登录会话',login:'请核对设备信息并确认登录',connect:'已发起连接',disconnect:'已断开'})[op])
 await refresh();draw()
}
function panel(title){
 $('#title').textContent=title
 content.replaceChildren()
 if(!modal.open)modal.showModal()
}
function openPanel(key){
 if(key==='about'){
   panel('使用帮助')
   for(const [heading,text] of [
     ['添加设备','主设备打开「添加设备」即可查看组网码和二维码。新设备输入组网码或扫码，主设备确认即可。'],
     ['快捷键','Ctrl + 1 / 2 / 3 切换页面，Ctrl + F 查找设备，Esc 收起详情。星标设备始终置顶。'],
     ['设备管理','点击「我的网络」中的设备查看详情。登录后可改名、编辑备注或移除个人设备。删除会立即断开目标设备的私网连接。共享设备仅供查看。'],
     ['后台连接','Ubuntu 由系统服务维护连接。Windows 可保留托盘，或在个人电脑上开启无人值守连接。主动断开后需要手动重连。'],
     ['私网域名','点击本机「地址与 DNS」或设备行。检查系统 DNS 可对比当前解析结果与设备地址。未返回 IPv6 时，可单独使用设备 IPv6 地址。'],
     ['卸载','进入「设置」选择「卸载应用」，按系统提示确认。管理员可在设备管理中要求旧设备重新认证。']
   ])content.append(el('strong',heading),el('p',text))
   return
 }
 if(key==='addDevice'){
   panel('添加设备')
   setupComputer()
 }
}
const roleLabels={server:"服务器",shared:'共享设备',app:'共享应用',storage:'共享存储'}
const dnsResult={
 ok:'解析正常，返回的地址与设备一致。',
 ipv4:'IPv4 可用，私网 DNS 未发布 IPv6 地址。',
 ipv6:'IPv6 可用，私网 DNS 未发布 IPv4 地址。',
 partial:'部分地址未返回，其他地址可用。',
 conflict:'解析到了非预期地址，请检查 DNS 和 hosts 文件。',
 disabled:'私网 DNS 未启用，请检查客户端设置与控制端配置。',
 missing:'缺少有效的私网域名或地址。',timeout:'解析超时，请重试。',
 unresolved:'系统无法解析该设备域名。',unavailable:'设备已变更或无法访问，请刷新。'
}
function details(n,passive=false){
 n=manager.merge(n)
 if(!passive){shortcuts.touch(n);queueMicrotask(automation.context)}
 $('#inspector').hidden=false
 if(!passive&&matchMedia('(max-width:849px)').matches)$('#collapse').focus()

 const local=!!n.nodeId&&n.nodeId===data.self?.nodeId
 const signature=JSON.stringify([n,data.siteId,data.state,data.dnsEnabled,data.magicDNS,manager.status()])
 if(passive&&detailRef?.nodeId===n.nodeId&&detailRef.siteId===data.siteId&&n.online&&manager.pending(n)&&$('#info .device-form input')===document.activeElement)return
 if(detailRef?.signature===signature){if(!passive)$('#inspector').scrollTop=0;reach.repaint();return}
 const info=$('#info')
 if(detailRef?.nodeId!==n.nodeId)$('#inspector').scrollTop=0
 const previous=detailRef,port=$('#servicePort')
 const sameTarget=previous&&previous.siteId===data.siteId&&previous.nodeId===n.nodeId&&previous.ip===n.ip&&previous.owner===data.self?.nodeId&&previous.account===data.account
 const draftPort=sameTarget&&port?{value:port.value,open:port.closest("details")?.open,focused:document.activeElement===port}:null
 const ref=detailRef={siteId:data.siteId,nodeId:n.nodeId,ip:n.ip,owner:data.self?.nodeId,account:data.account,signature}
 const heading=el('div',null,'device-heading'),glyph=el('div',null,'computer')
 glyph.append(icon(n.role?'server':n.type==='mobile'?'phone':'laptop'))
 const title=el('div')
 title.append(el('h2',n.name),el('small',[local?'本机':presence(n),!local&&n.online&&n.route,n.os].filter(Boolean).join(' · ')))
 heading.append(glyph,title)

 info.replaceChildren(heading)

 if(!passive)for(const row of document.querySelectorAll('.peer'))row.querySelector('.rowname').setAttribute('aria-pressed',String(row.dataset.id===n.nodeId))
 const advanced=el('details',null,'advanced')
 advanced.append(el('summary','技术信息'))
 function field(k,v,canCopy=false,target=info){
   if(!v)return
   const line=el('div',null,'detail')
   line.append(el('span',k),canCopy?copy(v):el('strong',v))
   if(canCopy&&v.length>21){
     line.classList.add('long-value')
     line.lastChild.title=v
   }
   target.append(line)
 }
 if(n.fleet)fleet.details(info,n.fleet)
 else if(n.role)field('共享用途',roleLabels[n.role])
 field('备注',n.note)
 if(!local&&!n.role&&n.online===false&&n.name){
   const base=name=>name?.toLowerCase().replace(/-\d+$/,'')
   const recent=[data.self,...manager.list()].find(other=>other?.online&&other.nodeId!==n.nodeId&&
     !other.role&&base(other.name)===base(n.name)&&other.ip!==n.ip)
   if(recent)info.append(el('small','发现名称相近的在线设备 '+recent.name+'。若曾重装，请对照地址、节点 ID 和注册时间，确认后再移除旧记录。'))
 }
 for(const a of n.addresses||[])field(a.includes(':')?'IPv6':'IPv4',a,true,a.includes(':')&&n.addresses.some(ip=>!ip.includes(':'))?advanced:info)
 field('私网域名',n.dns,true)
 field('客户端版本',n.version,false,advanced)
 if(!local&&!n.fleet?.pending)reach.mount(info,n,draftPort)
 if(!n.online)field('最近在线',n.seen?new Date(n.seen).toLocaleString():'')

 field('组网授权到期',n.expiry?new Date(n.expiry).toLocaleString():'')
 field('注册时间',Date.parse(n.created)>0?new Date(n.created).toLocaleString():'',false,advanced)
 if(!String(n.nodeId).startsWith("pending-"))field('节点 ID',n.nodeId,false,advanced)
 if(advanced.childElementCount>1)info.append(advanced)
 manager.actions(n,info)

 if(n.remote||data.state!=='Running'||!n.nodeId)return
 if(local)field('私网 DNS',!data.magicDNS?'控制端未启用':data.dnsEnabled?'已启用':'本机未启用')
 const box=el('div',null,'dns-result')
 box.setAttribute('role','status')
 const test=button('检查系统 DNS',async()=>{
   test.disabled=true
   box.textContent='正在核对系统解析与私网地址…'
   const result=await network.call('diagnoseDNS',{nodeId:n.nodeId,siteId:ref.siteId}).catch(()=>({}))
   if(ref!==detailRef)return
   test.disabled=false
   box.replaceChildren(el('strong',dnsResult[result.code]||'检测失败，请重试。'))
   for(const [label,values] of [['系统返回',result.actual],['未返回',result.missing],['非预期',result.unexpected],['与本地网段重叠，请核对路由',result.overlap]]){
     if(values?.length)box.append(el('p',label+'　'+values.join('、')))
   }
   const label={ok:'匹配',missing:'缺记录',unknown:'查询失败',conflict:'不匹配'}
   for(const c of result.checks||[]){
     box.append(el('p','IPv'+c.family+' · 系统'+label[c.system]+' · 引擎'+label[c.engine]))
     if(c.system==='missing'&&c.engine==='ok')box.append(el('p','请检查系统 DNS 分流、缓存或其他 VPN。'))
     if(c.engine==='missing'&&!['ipv4','ipv6'].includes(result.code))box.append(el('p','请核对组网记录与引擎配置。可先使用设备 IP。'))
   }
 })
 const diag=$('#networkChecks')
 if(diag)diag.append(test,box)
 else info.append(test,box)
}
$('#account').onclick=async()=>{const r=await network.call('account');if(r.error)notify(r.error)}
$('#close').onclick=()=>modal.close()
modal.onclose=()=>{if(modal.open)return;content.replaceChildren()}
document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openPanel(b.dataset.open))
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>page(b.dataset.page))
$('#find').oninput=devices
$('#filter').onchange=devices
$('#scope').onchange=devices
$('#order').onchange=()=>{shortcuts.sort();devices()}
$('#refresh').onclick=async()=>{
 const b=$('#refresh')
 b.disabled=true
 try{await refresh();manager.sync(true)}
 finally{setTimeout(()=>{b.disabled=false},450)}
}
$('#toggle').onclick=()=>data.state==='NeedsLogin'?data.auth?perform('login'):pairView.retry():perform(['Starting','Running'].includes(data.state)?'disconnect':'connect')
$('#clearIdentity').onclick=()=>perform('clearIdentity')
network.onUpdateRoute(route=>{
 const msg=route==='proxy'?'直连未成功，正在尝试代理…':'正在直连 GitHub…'
 const output=clientTransfer?$('#setupStatus'):$('#updateResult')
 if(output)output.textContent=msg
})
$('#stopCheck').onclick=()=>network.call('cancelUpdate')
$('#checkUpdates').onclick=async()=>{
 const button=$('#checkUpdates'),result=$('#updateResult')
 button.disabled=true
 $('#updateActions').hidden=true
 button.textContent='正在检查…';$('#stopCheck').hidden=false;result.textContent='正在直连 GitHub…'
 try{
   const r=await network.call('checkUpdates')
   $('#installUpdate').textContent='下载并安装'
   $('#updateActions').hidden=!r.available
   result.textContent=r.error||(r.available?
     '发现新版 v'+r.latest+'（'+Math.ceil(r.size/1048576)+' MB）。原地更新将保留配置。':
     '已是最新版本。GitHub 发布版本 v'+r.latest+'。')
 }catch{result.textContent='检查失败，请稍后重试。'}
 finally{button.disabled=false;button.textContent='检查更新';$('#stopCheck').hidden=true}
}
network.onProgress(pct=>{
 $('#updateActions progress').value=pct
 $('#updateResult').textContent=pct===100?'正在校验安装包…':'正在下载更新 '+pct+'%'
 if(pct===100)$('#cancelUpdate').hidden=true
})
$('#cancelUpdate').onclick=()=>network.call('cancelUpdate')
$('#installUpdate').onclick=async()=>{
 $('#checkUpdates').disabled=true
 $('#installUpdate').hidden=true
 $('#cancelUpdate').hidden=false
 const bar=$('#updateActions progress')
 bar.value=0;bar.hidden=false
 $('#updateResult').textContent='正在连接 GitHub…'
 try{
   const r=await network.call('installUpdate')
   $('#updateResult').textContent=r.error||(r.cancel?'已取消安装。':'已启动安装。')
 }catch{$('#updateResult').textContent='更新未完成，请重试。'}
 finally{
   bar.hidden=true
   $('#checkUpdates').disabled=false
   $('#installUpdate').hidden=false
   $('#cancelUpdate').hidden=true
 }
}
$('#uninstall').onclick=()=>perform('uninstall')
network.onTray(async key=>{
 if($('#identityPanel').open)return
 if(key==='commands')return commands.open()
 if(key==='error')return notify('托盘操作未完成，请刷新后检查连接状态。')
 if(modal.open||busy)return notify('请先完成当前操作。')
 if(key==='updates'){
   page('settings');section('app')
   $('#checkUpdates').scrollIntoView({block:'center'})
   $('#checkUpdates').click()
 }else if(key==='addDevice')openPanel('addDevice')
 else if(key==='dns'){
   await refresh()
   if(data.state==='Running'&&data.self&&!modal.open){page('home');details(data.self);$('#inspector').scrollTop=0}
   else notify('连接网络后可查看地址与 DNS。')
 }else if(key==='devices'){
   page('home');hideDetails(false)
   $('#find').focus()
   manager.sync(true)
 }else if(['home','settings','overview'].includes(key))page(key)
})
const identityPanel=$('#identityPanel')
$('#identityBack').onclick=()=>network.call('closeIdentity')
identityPanel.oncancel=e=>{e.preventDefault();$('#identityBack').click()}
network.onIdentityView((title,loading,host)=>{
 $('#identityTitle').textContent=title
 $('#identityProgress').textContent=loading?'正在加载…':host||''
 if(!identityPanel.open)identityPanel.showModal()
})
network.onIdentityClosed(reason=>{
 const account=$('#identityTitle').textContent==='账号中心'
 identityPanel.close()
 if(reason==='replace'||reason==='clear')return
 if(reason==='success'||!reason||account){if(account)backupSync?.clear();manager.sync(true);showSessions(true);pairView.invalidate();if(view==='settings'&&!$('#identity').hidden)pairView.status()}
 refresh()
})
network.onIdentityError(()=>notify('无法加载身份服务，请检查网络或在设置中切换到系统浏览器。'))
async function initialize(){
 const prefs=await network.call('settings')
 windows=prefs.windows
 const theme=$('#theme')
 theme.value=prefs.theme||'system'
 document.documentElement.dataset.theme=theme.value
 theme.onchange=async()=>{
   theme.disabled=true
   const r=await network.call('setting',{key:'theme',enabled:theme.value}).catch(()=>({error:'外观设置保存失败'}))
   theme.disabled=false
   if(r.error){theme.value=prefs.theme;notify(r.error)}
   else document.documentElement.dataset.theme=prefs.theme=theme.value
 }
 $('#unattendedRow').hidden=!windows
 for(const key of ['dns','unattended']){
   const input=$('#'+key)
   input.onchange=async()=>{
     if(busy){draw();return}
     busy=true;serial++
     const desired=input.checked
     input.disabled=true
     const r=await network.call(key,desired).catch(()=>({error:'修改失败，请重试。'}))
     busy=false
     if(r.error)notify(r.error)
     draw()
     await refresh()
   }
 }
 $('#serverName').textContent=prefs.host
 $('#accountName').parentElement.title=prefs.host||''
 $('#version').textContent='版本 '+prefs.version
 for(const key of ['externalBrowser','keepTray','autoRefresh','offline','startup','globalSearch']){
   const input=$('#'+key)
   input.checked=prefs[key]
   input.onchange=async()=>{
     input.disabled=true
     const r=await network.call('setting',{key,enabled:input.checked}).catch(()=>({error:'保存设置失败'}))
     input.disabled=false
     if(r.error){input.checked=prefs[key];notify(r.error)}
     else prefs[key]=input.checked
     if(r.pending)notify('偏好已保存，等待后台服务同步')
     if(key==='autoRefresh'&&input.checked&&prefs.configured)refresh()
     else if(key==='offline')$('#filter').value=input.checked?'all':'online'
     else if(key==='keepTray')diagnostics()
     automation.dependencies()
   }
 }
 settingsView.init(prefs)
 setupServers(prefs)
 backupSync=setupBackup(prefs)
 automation.setup(prefs)
 if(prefs.configured===false){
   for(const el of document.querySelectorAll('[data-page=home],[data-page=overview],#profile,[data-section=support],[data-section=automation],[data-section=network],[data-section=identity]'))el.hidden=true
   $('#keepTray').closest('label').hidden=true
   $('#globalSearch').closest('label').hidden=true;$('#miniOpen').parentElement.hidden=true
   section('servers')
   page('settings')
   $('#loginId').focus()
   return
 }
 section('general')
 $('#filter').value=prefs.offline?'all':'online'
 page('home')
 let lastSnapshot=0
 network.onSnapshot(snapshot=>{
   lastSnapshot=Date.now()
   if(!document.hidden)refresh({snapshot})
 })
 let retry
 const recover=()=>{
   clearTimeout(retry)
   retry=setTimeout(()=>{if(Date.now()-lastSnapshot>350)refresh()},200)
 }
 network.onNetworkChange(()=>{if($('#autoRefresh').checked&&!document.hidden)refresh()})
 network.onResume(recover)
 window.addEventListener('online',()=>{network.call('linkRestored');recover()})
 window.addEventListener('offline',refresh)
 window.addEventListener('focus',recover)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)recover()})
 continuePair=prefs.continuePair
 continueLogin=prefs.continueLogin&&!continuePair
 refresh()
 // Even in manual mode, resolve transient states if a main-process notification is missed.
 setInterval(()=>{
   if(!document.hidden&&Date.now()-lastSnapshot>=4000&&
     (data.auth||data.error||$('#joined')||['NoState','Starting','NeedsMachineAuth'].includes(data.state)||
     (data.state==='Running'&&data.self?.online===false)))refresh()
 },4000)
}
window.addEventListener('DOMContentLoaded',initialize,{once:true})

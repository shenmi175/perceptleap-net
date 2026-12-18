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

 },cls)
 if(cls==='ip'){b.append(icon('copy'));b.setAttribute('aria-label','复制 '+text)}
 return b
}
const labels={NoState:'网络服务启动中',Running:'已连接',Stopped:'已断开',Starting:'正在连接',NeedsLogin:'未连接',Foreign:'已有其他网络',NeedsMachineAuth:'等待批准'}
function draw(){
 const on=data.state==='Running',self=data.self||{},auth=data.auth
 const state=$('#state'),toggle=$('#toggle')
 state.textContent=auth?'等待确认设备':labels[data.state]||'引擎不可用'
 $('#dns').checked=!!data.dnsEnabled
 $('#unattended').checked=!!data.unattended
 for(const key of ['dns','unattended'])$('#'+key).disabled=busy||!on
 $('#backgroundStatus').textContent=windows&&!data.unattended?'当前连接依赖 Windows 用户会话。退出桌面可能断开组网。':'系统服务独立运行。主动断开后，重启服务也不会自动连接。'
 if(on&&data.hasWarnings)state.textContent='已连接 · 检查网络'
 if(on&&self.online===false)state.textContent='等待网络恢复'
 state.className=auth||on&&(!self.online||data.hasWarnings)?'wait':on?'online':''
 $('#device').textContent=manager.merge(self).name||'本机'
 $('#accountName').textContent=data.account||'尚未绑定账号'
 $('#profile span').textContent=data.account||'账号'
 $('#profile').title=data.account?'本机组网账号 · '+data.account:'账号与帮助'
 manager.describe()
 $('#system').textContent=(data.account||'此设备')+(self.os?'  ·  '+self.os:'')+(self.version?'  ·  v'+self.version:'')
 toggle.setAttribute('aria-checked',String(on))
 toggle.disabled=busy||!['Running','NeedsLogin','Stopped','Starting'].includes(data.state)
 toggle.title=on||data.state==='Starting'?'断开连接':'连接网络'
 const step=$('#step')
 step.replaceChildren()
 if(on){
   step.append(el('span','本机地址'),self.ip?copy(self.ip):el('span','等待分配'))

   step.append(button('本机详情',()=>details(self),'link'))
   if(data.hasWarnings)step.append(el('p','网络引擎报告异常，请检查网络和私网 DNS。'))
 }else if(auth||data.state==='NeedsLogin'){
   step.append(el('p','使用已有账号登录并确认本机。'),
     button(auth?'继续登录':'登录并注册设备',()=>perform('login'),'primary'),
     ...(canJoin()?[button('使用邀请码',()=>openPanel('join'),'link')]:[]))
   if(auth)step.append(button('复制登录链接',()=>perform('copyLogin'),'link'))
 }else if(data.state==='Starting'){step.append(el('p','系统服务正在尝试连接。'),button('停止连接',()=>perform('disconnect'),'link'))
 }else if(!toggle.disabled){
   step.append(el('p','重新连接即可访问网络设备。'),button('重新连接',()=>toggle.click(),'primary'))
 }else step.append(el('p',data.error||(data.state==='Foreign'?'请先检查已有的网络账户。':'正在同步连接状态…')))
 if(data.state==='Stopped'&&self.nodeId)step.append(button('本机详情',()=>details(self),'link'))
 if(modal.open&&!$('#tabs').hidden&&$('#tabs [data-open=join]').classList.contains('active')&&!canJoin())openPanel('invite')
 if(modal.open&&$('#joined'))$('#tabs').hidden=!canJoin()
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
function devices(){
 const list=$('#list')
 const focused=document.activeElement.closest('.peer')?.dataset.id
 const focusCopy=document.activeElement.classList.contains('ip')
 const query=$('#find').value.trim().toLowerCase(),filter=$('#filter').value
 const all=manager.list()
 $('#scope').hidden=!data.shared?.length
 if($('#scope').hidden)$('#scope').value='all'
 const scope=$('#scope').value
 const peers=all.filter(n=>(scope==='all'||(scope==='shared')===!!n.role)&&[n.name,n.note,...(n.addresses||[]),n.os,n.dns,n.nodeId].join(' ').toLowerCase().includes(query)&&
    (filter==='all'||n.online===(filter==='online'))).sort((a,b)=>Number(b.online)-Number(a.online))
 // A filtered-out record must never remain an actionable selection.
 if(detailRef&&detailRef.nodeId!==data.self?.nodeId&&!peers.some(n=>n.nodeId===detailRef.nodeId))hideDetails(false)
 if(quick.matches(':popover-open'))quick.hidePopover()
 $('#count').textContent=peers.length
 list.replaceChildren()
 for(const n of peers){
   const row=el('div',null,'peer'),name=button('',()=>details(n),'rowname')
   const glyph=el('div',null,'glyph')
   glyph.append(icon(n.role?'server':/android|ios/i.test(n.os)?'phone':'laptop'))
   const title=el('div')
   title.append(el('strong',n.name),el('small',n.role?roleLabels[n.role]:n.note||n.os||'个人设备'))
   name.append(glyph,title)
   row.dataset.id=n.nodeId||''
   if(manager.pending(n))title.append(el('small','未保存草稿','draft-mark'))
   name.setAttribute('aria-pressed',String(!!n.nodeId&&detailRef?.nodeId===n.nodeId))
   const ip=n.ip||n.addresses?.[0]
   row.append(name,el('span',n.online?'在线':'离线','badge'+(n.online?' online':'')),ip?copy(ip):el('small','未分配'))
   attachActions(row,n)
   row.onclick=e=>{if(!e.target.closest('button'))details(n)}
   list.append(row)
   if(focused&&focused===n.nodeId)row.querySelector(focusCopy?'.ip':'.rowname')?.focus({preventScroll:true})
 }
 if(peers.length)return
 const box=el('div',null,'empty')
 const disconnected=data.state!=='Running'
 box.append(icon('devices'),el('strong',all.length?'未找到匹配设备':disconnected?'连接后查看设备':'还没有其他设备'))
 if(disconnected)box.append(el('p',data.auth?'完成登录并确认设备后自动刷新。':'加入网络后，可查看在线状态和复制 IP。'))

 list.append(box)
}
async function refresh(){
 if(busy){queued=true;return}
 if(refreshing){queued=true;return}
 refreshing=true
 const id=++serial
 const {traffic,...next}=await network.call('status').catch(()=>({error:'无法读取网络状态'}))
 refreshing=false
 if(queued){queued=false;queueMicrotask(refresh)}
 if(id!==serial||busy)return
 overview.sample(next,traffic)
 if(JSON.stringify(next)!==JSON.stringify(data)){
   data=next
   manager.sync()
   draw()
 }else if(view==='overview')overview.draw()
}
function section(key){
 for(const b of document.querySelectorAll('[data-section]')){
   const selected=b.dataset.section===key
   b.setAttribute('aria-pressed',String(selected))
   $('#'+b.dataset.section).hidden=!selected
 }
 $('.settings-body').scrollTop=0
 if(key==='identity')showSessions()
}
document.querySelectorAll('[data-section]').forEach(b=>b.onclick=()=>section(b.dataset.section))
function page(key){
 $('#toast').hidden=true
 view=key
 $('#overview').hidden=key!=='overview'
 $('#settings').hidden=key!=='settings'
 $('#workspace').hidden=key!=='home'
 document.querySelectorAll('[data-page]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.page===key)))
 if(key==='home')devices()
 else if(key==='overview'){overview.draw();refresh()}
 else{if(data.self?.nodeId)manager.sync(true);showSessions()}
}
async function perform(op,value){
 if(busy)return
 busy=true;serial++
 const buttons=[...document.querySelectorAll('button:not(:disabled):not([data-page]):not(#close)')]
 buttons.forEach(b=>b.disabled=true)
 if(['connect','disconnect'].includes(op))$('#state').textContent=op==='connect'?'正在连接':'正在断开'
 else notify(op==='login'?'正在获取登录链接…':'正在处理，请稍候…')
 const r=await network.call(op,value).catch(()=>({error:'操作失败，请重试。'}))
 buttons.forEach(b=>b.disabled=false)
 busy=false
 content.querySelector('.feedback')?.remove()
 $('#toast').hidden=true
 if(r.cancel){if(queued)await refresh();return}
 if(op==='uninstall'&&!r.error)return
 if(r.error){notify(r.error);await refresh();draw();return}
 if(op==='clearIdentity'){manager.clear();manager.sync();draw();showSessions()}
 if(op==='copyLogin'){notify('已复制登录链接，请在本机浏览器打开，勿转发。');return}
 modal.close()
 if(!['connect','disconnect'].includes(op))notify(({clearIdentity:'已清除应用内登录会话',login:'请核对设备信息并确认登录',join:'已加入网络',connect:'已发起连接',disconnect:'已断开'})[op])
 await refresh();draw()
}
function panel(title,tabs=false){
 $('#title').textContent=title
 $('#tabs').hidden=!tabs
 content.replaceChildren()
 if(!modal.open)modal.showModal()
}
function canJoin(){
 return ['NeedsLogin','Stopped','NeedsMachineAuth'].includes(data.state)
}
function openPanel(key){
 if(key==='about'){
   panel('使用帮助')
   for(const [heading,text] of [
     ['加入网络','点击「登录并注册设备」，在身份窗口登录已有账号，然后核对设备名称并确认注册。同一账号下的设备可互访。'],
     ['设备管理','点击「我的网络」中的设备查看详情。登录后可改名、编辑备注或移除个人设备。删除会立即断开目标设备的私网连接。共享设备仅供查看。'],
     ['后台连接','Ubuntu 由系统服务维护连接。Windows 可保留托盘，或在个人电脑上开启无人值守连接。主动断开后需要手动重连。'],
     ['私网域名','点击本机「地址与 DNS」或设备行。检查系统 DNS 可对比当前解析结果与设备地址。未返回 IPv6 时，可单独使用设备 IPv6 地址。'],
     ['卸载','进入「设置」选择「卸载应用」，按系统提示确认。管理员可在设备管理中要求旧设备重新认证。']
   ])content.append(el('strong',heading),el('p',text))
   return
 }
 if(key==='join'&&!canJoin())key='invite'
 panel('添加设备',canJoin())
 document.querySelectorAll('#tabs button').forEach(b=>{b.classList.toggle('active',b.dataset.open===key);b.setAttribute('aria-pressed',String(b.dataset.open===key))})
 if(key==='invite'){
   setupComputer()
 }else{
   const input=el('input')
   input.autocomplete='off'
   input.type='password'
   input.placeholder='粘贴一次性邀请码'
   const go=button('加入网络',()=>perform('join',input.value.trim()),'primary')
   go.disabled=true
   input.oninput=()=>go.disabled=!input.value.trim()
   input.onkeydown=e=>{if(e.key==='Enter')go.click()}
   content.append(el('p','仅使用管理员提供的一次性邀请码。个人设备请直接登录同一账号。'),input,go)
   input.focus()
 }
}
const roleLabels={shared:'共享设备',app:'共享应用 · TCP 443',storage:'共享存储 · TCP 445'}
const dnsResult={
 ok:'解析正常，返回的地址与设备一致。',
 partial:'部分地址未返回，其他地址可用。',
 conflict:'解析到了非预期地址，请检查 DNS 和 hosts 文件。',
 disabled:'私网 DNS 未启用，请检查客户端设置与控制端配置。',
 missing:'缺少有效的私网域名或地址。',timeout:'解析超时，请重试。',
 unresolved:'系统无法解析该设备域名。',unavailable:'设备已变更或无法访问，请刷新。'
}
function details(n,passive=false){
 n=manager.merge(n)
 $('#inspector').hidden=false
 if(!passive&&matchMedia('(max-width:849px)').matches)$('#collapse').focus()

 const local=!!n.nodeId&&n.nodeId===data.self?.nodeId
 const signature=JSON.stringify([n,data.siteId,data.state,data.dnsEnabled,data.magicDNS,manager.status()])
 if(passive&&detailRef?.nodeId===n.nodeId&&detailRef.siteId===data.siteId&&manager.pending(n)&&$('#info .device-form input')===document.activeElement)return
 if(detailRef?.signature===signature){if(!passive)$('#inspector').scrollTop=0;return}
 const info=$('#info')
 if(detailRef?.nodeId!==n.nodeId)$('#inspector').scrollTop=0
 const ref=detailRef={siteId:data.siteId,nodeId:n.nodeId,signature}
 const heading=el('div',null,'device-heading'),glyph=el('div',null,'computer')
 glyph.append(icon(n.role?'server':n.type==='mobile'?'phone':'laptop'))
 const title=el('div')
 title.append(el('h2',n.name),el('small',[local?'本机':n.online?'在线':'离线',n.os,n.version&&'v'+n.version].filter(Boolean).join(' · ')))
 heading.append(glyph,title)

 info.replaceChildren(heading)
 if(!passive)for(const row of document.querySelectorAll('.peer'))row.querySelector('.rowname').setAttribute('aria-pressed',String(row.dataset.id===n.nodeId))
 const advanced=el('details',null,'advanced')
 advanced.append(el('summary','技术信息'))
 function field(k,v,canCopy=false,target=info){
   if(!v)return
   const line=el('div',null,'detail')
   line.append(el('span',k),canCopy?copy(v):el('strong',v))
   target.append(line)
 }
 if(n.role)field('共享用途',roleLabels[n.role])
 field('备注',n.note)
 for(const a of n.addresses||[])field(a.includes(':')?'IPv6':'IPv4',a,true,a.includes(':')&&n.addresses.some(ip=>!ip.includes(':'))?advanced:info)
 field('私网域名',n.dns,true)
 field('连接方式',local?'本机':n.route||'暂无活动路径')
 field('最近在线',n.online?'现在':n.seen?new Date(n.seen).toLocaleString():'')
 field('注册时间',Date.parse(n.created)>0?new Date(n.created).toLocaleString():'',false,advanced)
 field('节点 ID',n.nodeId,false,advanced)
 if(advanced.childElementCount>1)info.append(advanced)
 manager.actions(n,info)

 if(n.remote||data.state!=='Running'||!n.nodeId)return
 field('私网 DNS',!data.magicDNS?'控制端未启用':data.dnsEnabled?'已启用':'本机未启用')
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
 })
 info.append(test,box)
}
$('#account').onclick=async()=>{const r=await network.call('account');if(r.error)notify(r.error)}
$('#close').onclick=()=>modal.close()
modal.onclose=()=>{if(modal.open)return;content.replaceChildren()}
document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openPanel(b.dataset.open))
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>page(b.dataset.page))
$('#find').oninput=devices
$('#filter').onchange=devices
$('#scope').onchange=devices
$('#refresh').onclick=async()=>{
 const b=$('#refresh')
 b.disabled=true
 try{await refresh();manager.sync(true)}
 finally{setTimeout(()=>{b.disabled=false},450)}
}
$('#toggle').onclick=()=>perform(['Starting','Running'].includes(data.state)?'disconnect':'connect')
$('#clearIdentity').onclick=()=>perform('clearIdentity')
$('#checkUpdates').onclick=async()=>{
 const button=$('#checkUpdates'),result=$('#updateResult')
 button.disabled=true
 $('#updateActions').hidden=true
 button.textContent='正在检查…'
 try{
   const r=await network.call('checkUpdates')
   $('#updateActions').hidden=!r.available
   result.textContent=r.error||(r.available?
     '发现新版 v'+r.latest+'（'+Math.ceil(r.size/1048576)+' MB）。原地更新将保留配置。':
     '已是最新版本。GitHub 发布版本 v'+r.latest+'。')
 }catch{result.textContent='检查失败，请稍后重试。'}
 finally{button.disabled=false;button.textContent='检查更新'}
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
 if(key==='error')return notify('托盘操作未完成，请刷新后检查连接状态。')
 if(modal.open||busy)return notify('请先完成当前操作。')
 if(key==='updates'){
   page('settings');section('app')
   $('#checkUpdates').scrollIntoView({block:'center'})
   $('#checkUpdates').click()
 }else if(key==='invite')openPanel('invite')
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
network.onIdentityView((title,loading)=>{
 $('#identityTitle').textContent=title
 $('#identityProgress').textContent=loading?'正在加载…':''
 if(!identityPanel.open)identityPanel.showModal()
})
network.onIdentityClosed(reason=>{
 const account=$('#identityTitle').textContent==='账号中心'
 identityPanel.close()
 if(reason==='replace'||reason==='clear')return
 if(reason==='success'||!reason||account){manager.sync(true);showSessions()}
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
 $('#version').textContent='版本 '+prefs.version
 for(const key of ['externalBrowser','keepTray','autoRefresh','offline']){
   const input=$('#'+key)
   input.checked=prefs[key]
   input.onchange=async()=>{
     input.disabled=true
     const r=await network.call('setting',{key,enabled:input.checked})
     input.disabled=false
     if(r.error){input.checked=!input.checked;notify(r.error)}
     else if(key==='autoRefresh'&&input.checked)refresh()
     else if(key==='offline')$('#filter').value=input.checked?'all':'online'
   }
 }
 section('identity')
 $('#filter').value=prefs.offline?'all':'online'
 page('home')
 const recover=()=>{refresh();setTimeout(refresh,1800)}
 network.onResume(recover)
 window.addEventListener('online',recover)
 window.addEventListener('offline',refresh)
 window.addEventListener('focus',refresh)
 refresh()
 // Keep refreshing transitions even when routine device polling is disabled.
 setInterval(()=>{
   if($('#autoRefresh').checked||$('#joined')||data.auth||data.error||['Starting','NoState','NeedsMachineAuth'].includes(data.state)||
      (data.state==='Running'&&data.self?.online===false))refresh()
 },4000)
}
window.addEventListener('DOMContentLoaded',initialize,{once:true})

// Shared device controls. All writes still go through the management preflight.
const quick=$('#quick')
function copied(b,text){
 $('#announce').textContent='已复制 '+text
 b.classList.add('copied')
 if(b.classList.contains('more'))b.textContent='✓'
 b.querySelector('i')?.replaceWith(icon('check'))
 clearTimeout(b.restore)
 b.restore=setTimeout(()=>{
   b.classList.remove('copied')
   if(b.classList.contains('more'))b.textContent='⋯'
   b.querySelector('i')?.replaceWith(icon('copy'))
 },1600)
}
function hideDetails(focus=true){
 const id=detailRef?.nodeId
 detailRef=null
 queueMicrotask(automation.context)
 $('#inspector').hidden=true
 $('#info').replaceChildren()
 const rows=[...document.querySelectorAll('.peer')]
 for(const row of rows)row.querySelector('.rowname').setAttribute('aria-pressed','false')
 if(focus)(rows.find(row=>row.dataset.id===id)?.querySelector('.rowname')||$('#find')).focus({preventScroll:true})
}
$('#collapse').onclick=()=>hideDetails()
$('#profile').onclick=()=>{if(view==='settings')section('identity');else{section('identity');page('settings')}}
document.addEventListener('keydown',e=>{
 if(e.isComposing||$('#commands').open||$('#filterMenu').matches(':popover-open')||modal.open||$('#identityPanel').open||$('#pairReview').open||quick.matches(':popover-open'))return
 if(document.body.classList.contains('welcome'))return
 if(e.ctrlKey&&['1','2','3'].includes(e.key)){
   e.preventDefault();page(['home','overview','settings'][Number(e.key)-1]);return
 }
 if(view==='home'&&e.key==='Escape'&&detailRef)hideDetails()
 if(e.ctrlKey&&(e.code==='KeyF'||e.key.toLowerCase()==='f')){
   if(view!=='home')page('home')
   e.preventDefault()
   if(matchMedia('(max-width:849px)').matches)hideDetails(false)
   $('#find').focus()
   $('#find').select()
 }
})
function attachActions(row,n){
 const more=button('⋯',e=>show(e),'more')
 more.setAttribute('aria-haspopup','menu')
 more.setAttribute('aria-label',n.name+' 的操作')
 row.append(more)
 row.oncontextmenu=e=>{e.preventDefault();show(e)}
 function show(e){
   const site=data.siteId
   const pos=more.getBoundingClientRect()
   quick.replaceChildren()
   function item(label,run){
     const b=button(label,async()=>{
       quick.hidePopover()
       const target=manager.current(n.nodeId)
       if(!target||site!==data.siteId)return notify('设备已变化，请刷新。')
       await run(target)
     },label==='删除设备'?'danger':'')
     b.setAttribute('role','menuitem')
     quick.append(b)
   }
   for(const [key,label] of [['ip','复制 IP 地址'],['dns','复制私网域名']]){
     if(n[key])item(label,async target=>{
       const value=target[key]
       if(!value)return
       const r=await network.call('copy',value)
       if(r.ok)copied(key==='ip'?row.querySelector('.ip')||more:more,value)
       else notify(r.error)
     })
   }
   item('查看设备详情',target=>details(target))
   for(const [label] of manager.options(n))item(label,target=>{
     const option=manager.options(target).find(([name])=>name===label)
     if(!option)return notify('权限已变化，请重新选择设备。')
     details(target)
     return option[1]()
   })
   document.querySelector('.peer[data-menu]')?.removeAttribute('data-menu')
   row.dataset.menu=''
   quick.showPopover()
   quick.style.left=Math.max(6,Math.min(e.clientX||pos.left,innerWidth-quick.offsetWidth-8))+'px'
   quick.style.top=Math.max(6,Math.min(e.clientY||pos.bottom,innerHeight-quick.offsetHeight-8))+'px'
   quick.firstChild.focus()
 }
}
quick.ontoggle=e=>{if(e.newState==='closed')quick.replaceChildren()}
quick.onkeydown=e=>{
 const items=[...quick.children],index=items.indexOf(document.activeElement)
 if(e.key==='Escape'){
   e.preventDefault();quick.hidePopover()
   document.querySelector('.peer[data-menu] .more')?.focus()
 }
 if(['ArrowDown','ArrowUp'].includes(e.key)){
   e.preventDefault()
   items[(index+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus()
 }
}
let clientTransfer=false
function setupComputer(){
 const initial=data.state==='Running'?new Set((data.peers||[]).map(n=>n.nodeId)):null
 const joined=el('p')
 joined.setAttribute('role','status')
 joined.id='joined'
 joined.update=()=>{
   if(!initial||data.state!=='Running')return
   const node=data.peers?.find(n=>n.nodeId&&!initial.has(n.nodeId)&&n.online)
   if(node)joined.textContent='已发现新设备 · '+node.name
 }
 const controls=el('div',null,'actions'),status=el('p'),guide=el('p')
 status.setAttribute('role','status')
 let platform
 for(const name of ['Ubuntu','Windows','Android']){
   const b=button(name,()=>{
     platform=name
     for(const choice of controls.children)choice.setAttribute('aria-pressed',String(choice===b))
     guide.textContent=name==='Android'?'安装 ARM64 APK 后打开主设备配对扫码，或选择账号登录。':'打开屿连，选择「加入已有网络」。'
   })
   controls.append(b)
 }
 controls.children[windows?1:0].click()
 function action(label,op,value,success){
   return button(label,async e=>{
     const b=e.currentTarget
     b.disabled=true
     if(op==='downloadClient'){
       clientTransfer=true
       renderTransfer()
       status.textContent='正在验证公开版本…'
     }
     const r=await network.call(op,value?.()).catch(()=>({error:'操作失败，请重试。'}))
     b.disabled=false
     if(op==='downloadClient'){
       clientTransfer=false
       const active=$('#setupStatus')
       active?.reset()
       if(active)active.textContent=r.error||success
     }
     status.textContent=r.cancel?'':r.error||(typeof success==='function'?success():success)
   })
 }
 const download=action('下载安装包','downloadClient',()=>platform==='Android'?'android':platform==='Ubuntu'?'linux':'win32','安装包已保存到下载目录。')
 const local=action('查看本地安装包','installer',()=>platform,'已定位安装包。')
 const line=el('div',null,'actions')
 const cancel=button('取消下载',()=>network.call('cancelUpdate'))
 line.append(download,local,cancel)
 function renderTransfer(){
   for(const b of [...controls.children,download,local])b.disabled=clientTransfer
   cancel.hidden=!clientTransfer
   local.hidden=clientTransfer
 }
 status.reset=renderTransfer
 renderTransfer()
 status.id='setupStatus'
 const identifier=el('code','正在读取登录信息…')
 const copyLogin=action('复制登录标识','copyLoginHint',()=>identifier.textContent,()=>copyLogin.textContent==='复制组网域名'?'已复制组网域名。':'已复制，可在新电脑的「加入已有网络」中粘贴。')
 copyLogin.className='primary'
 copyLogin.disabled=true
 const steps=el('p','电脑选择「加入已有网络」，手机选择「账号登录」，粘贴下方标识，登录同一账号并确认设备。')
 network.call('loginHint').then(r=>{
   identifier.textContent=r.text||'无法读取登录信息'
   copyLogin.disabled=!r.text
   if(r.text&&!r.hasUser){
     copyLogin.textContent='复制组网域名'
     steps.textContent='电脑选择「加入已有网络」，手机选择「账号登录」，输入用户名、@ 和下方组网域名，然后确认设备。'
   }
 })
 const extra=el('details',null,'setup-extra')
 extra.append(el('summary','获取客户端 · Ubuntu / Windows / Android'),controls,guide,line,
   el('p','从 GitHub 下载已发布版本并校验签名。试用版可选择本地安装包。'))
 const login=el('div',null,'join-login')
 login.append(el('strong','用同一账号加入'),steps,identifier,copyLogin,el('small','登录标识只用于查找登录页，不包含密码。'))
 const offer=pairView.offer()
 content.append(login,offer,joined,status,extra,button('接入 Docker 服务器',fleet.open,'link'))
}
network.onClientProgress(pct=>{
 const status=$('#setupStatus')
 if(status)status.textContent='正在下载 '+pct+'%'
})

let sessionRequest=0
const sessionDate=value=>value&&Number.isFinite(new Date(value).getTime())?
 new Date(value).toLocaleString('zh-CN',{hour12:false}):'未知'
let sessionKey='',sessionUntil=0
async function showSessions(force=false){
 const key=JSON.stringify([data.siteId,data.self?.nodeId,data.account])
 if(force||key!==sessionKey){
   sessionKey=key;sessionUntil=0;sessionRequest++
   $('#logoutRow').hidden=true;$('#currentSession').textContent=''
   $('#otherSessions').replaceChildren()
   $('#otherSessions').hidden=true
 }
 if(view!=='settings'||$('#identity').hidden)return
 if(Date.now()<sessionUntil)return
 sessionUntil=Date.now()+60000
 const seq=++sessionRequest
 const current=$('#currentSession'),list=$('#otherSessions')
 $('#checkSessions').disabled=true
 if(!current.textContent)current.textContent='正在核对…'
 const result=await network.call('identitySessions').catch(()=>({error:'身份服务暂不可用'}))
 if(seq!==sessionRequest)return
 $('#checkSessions').disabled=false
 list.replaceChildren()
 list.hidden=true
 $('#logoutRow').hidden=!!result.login
 if(result.login||result.error||!Array.isArray(result.sessions)){
   sessionUntil=Date.now()+60000
   current.textContent=result.error||'未登录应用，不影响已授权的设备连接。'
   return
 }
 const duration=result.remembered?'已记住本机':'仅本次使用，完全退出应用后结束'
 current.textContent=result.name+' · '+duration+' · 最晚到期 '+sessionDate(result.expires)
 list.hidden=false
 list.append(el('strong','其他登录会话'))
 if(!result.sessions.length)list.append(el('small','暂无其他活动会话'))
 for(const s of result.sessions){
   const row=el('div',null,'session-row'),title=el('span',s.label)
   title.append(el('small','最近使用 '+sessionDate(s.lastUsed)+' · 到期 '+sessionDate(s.expires)))
   const remove=button('撤销登录',async()=>{
     remove.disabled=true
     const r=await network.call('revokeSession',s.id).catch(()=>({error:'撤销失败'}))
     remove.disabled=false
     if(r.error)notify(r.error)
     if(r.ok)showSessions(true)
   },'danger')
   row.append(title,remove)
   list.append(row)
 }
 if(result.more)list.append(el('small','请在账号中心查看完整会话列表。'))
}
$('#checkSessions').onclick=showSessions

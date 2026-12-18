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
 $('#inspector').hidden=true
 $('#info').replaceChildren()
 const rows=[...document.querySelectorAll('.peer')]
 for(const row of rows)row.querySelector('.rowname').setAttribute('aria-pressed','false')
 if(focus)(rows.find(row=>row.dataset.id===id)?.querySelector('.rowname')||$('#find')).focus({preventScroll:true})
}
$('#collapse').onclick=()=>hideDetails()
$('#profile').onclick=()=>{if(view==='settings')section('identity');else{section('identity');page('settings')}}
$('#signIn').onclick=()=>manager.authorize()
document.addEventListener('keydown',e=>{
 if(modal.open||$('#identityPanel').open||quick.matches(':popover-open'))return
 if(view==='home'&&e.key==='Escape'&&detailRef)hideDetails()
 if(view==='home'&&e.ctrlKey&&e.key==='f'){
   e.preventDefault()
   if(matchMedia('(max-width:849px)').matches)hideDetails(false)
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
   quick.showPopover()
   quick.style.left=Math.max(6,Math.min(e.clientX||pos.left,innerWidth-quick.offsetWidth-8))+'px'
   quick.style.top=Math.max(6,Math.min(e.clientY||pos.bottom,innerHeight-quick.offsetHeight-8))+'px'
   quick.firstChild.focus()
 }
}
quick.ontoggle=e=>{if(e.newState==='closed')quick.replaceChildren()}
quick.onkeydown=e=>{
 const items=[...quick.children],index=items.indexOf(document.activeElement)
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
 for(const name of ['Ubuntu','Windows']){
   const b=button(name,()=>{
     platform=name
     for(const choice of controls.children)choice.setAttribute('aria-pressed',String(choice===b))
     guide.textContent=name==='Ubuntu'?'Ubuntu 首次启动时可输入接入码。':'Windows 首次安装时可输入接入码。'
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
     status.textContent=r.cancel?'':r.error||success
   })
 }
 const download=action('下载安装包','downloadClient',()=>platform==='Ubuntu'?'linux':'win32','安装包已保存到下载目录。')
 const local=action('查看本地安装包','installer',()=>platform,'已定位安装包。')
 const save=action('导出 site.json','exportSite',null,'已导出站点配置，请仅分享给可信设备。')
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
 const code=el('code','正在读取站点…')
 const copyCode=action('复制站点接入码','copySiteCode',null,'已复制接入码，只包含两个站点域名。')
 copyCode.className='primary'
 network.call('siteCode').then(r=>{code.textContent=r.code||'无法读取站点';copyCode.disabled=!r.code})
 const extra=el('details',null,'setup-extra')
 extra.append(el('summary','安装程序与旧版配置'),controls,guide,line,
   el('p','下载会访问 GitHub，安装包需通过签名校验。旧版可导入站点配置。'),save)
 content.append(el('strong','在另一台电脑上打开屿连'),
   el('p','已配置同一站点？直接登录同一账号并确认新设备，无需邀请码。'),
   el('strong','首次配置时，粘贴站点接入码'),code,copyCode,
   el('p','Ubuntu 在首次启动时输入，Windows 在安装时输入。请核对网络与身份服务域名，接入码不含登录凭据。'),
   joined,status,extra)
}
network.onClientProgress(pct=>{
 const status=$('#setupStatus')
 if(status)status.textContent='正在下载 '+pct+'%'
})

let sessionRequest=0
const sessionDate=value=>value&&Number.isFinite(new Date(value).getTime())?
 new Date(value).toLocaleString('zh-CN',{hour12:false}):'未知'
async function showSessions(){
 if(view!=='settings'||$('#identity').hidden)return
 const seq=++sessionRequest
 const current=$('#currentSession'),list=$('#otherSessions')
 $('#checkSessions').disabled=true
 current.textContent='正在核对…'
 list.replaceChildren()
 list.hidden=true
 const result=await network.call('identitySessions').catch(()=>({error:'身份服务暂不可用'}))
 if(seq!==sessionRequest)return
 $('#checkSessions').disabled=false
 if(result.error||result.login){
   current.textContent=result.error||'没有应用内登录会话。在可信电脑上登录时可选择「记住我」。'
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
     if(r.ok)showSessions()
   },'danger')
   row.append(title,remove)
   list.append(row)
 }
 if(result.more)list.append(el('small','请在账号中心查看完整会话列表。'))
}
$('#checkSessions').onclick=showSessions

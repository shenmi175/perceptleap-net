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
$('#profile').onclick=()=>{page('settings');section('identity')}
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
     guide.textContent=name==='Ubuntu'?'在新电脑上安装 .deb 软件包。':'在新电脑上运行 .exe 安装程序。'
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
 content.append(el('strong','1　选择新电脑的系统'),controls,line,
   el('p','下载会访问 GitHub，仅获取通过签名校验的公开安装包。'),
   el('strong','2　将安装包和站点配置传到新电脑'),save,
   el('p','配置仅含网络和身份服务域名，不含登录凭据。'),
   el('strong','3　在新电脑上登录同一账号'),guide,
   el('p','首次启动选择 site.json，登录并确认新设备。接入后设备会自动显示，无需邀请码。'),joined,status)
}
network.onClientProgress(pct=>{
 const status=$('#setupStatus')
 if(status)status.textContent='正在下载 '+pct+'%'
})

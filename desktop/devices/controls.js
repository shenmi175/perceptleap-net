// Shared device controls. All writes still go through the management preflight.
const quick=$('#quick')
function copied(b,text){
 $('#announce').textContent=L('common.copied',{text})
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
   const field=privateServices.active()?$('#serviceSearch'):$('#find')
   field.focus()
   field.select()
 }
})
function attachActions(row,n){
 const more=button('⋯',e=>show(e),'more')
 more.setAttribute('aria-haspopup','menu')
 more.setAttribute('aria-label',L('devices.actionsFor',{device:n.name}))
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
       if(!target||site!==data.siteId)return notify(L('devices.changed'))
       await run(target)
     },[L('devices.delete'),L('devices.lost')].includes(label)?'danger':'')
     b.setAttribute('role','menuitem')
     quick.append(b)
   }
   for(const [key,label] of [['ip',L('devices.copyIp')],['dns',L('devices.copyDns')]]){
     if(n[key])item(label,async target=>{
       const value=target[key]
       if(!value)return
       const r=await network.call('copy',value)
       if(r.ok)copied(key==='ip'?row.querySelector('.ip')||more:more,value)
       else notify(r.error)
     })
   }
   item(L('devices.show'),target=>details(target))
   for(const [label] of manager.options(n))item(label,target=>{
     const option=manager.options(target).find(([name])=>name===label)
     if(!option)return notify(L('devices.privilegesChanged'))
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
   if(node)joined.textContent=L('devices.discovered',{name:node.name})
 }
 const controls=el('div',null,'actions'),status=el('p'),guide=el('p')
 status.setAttribute('role','status')
 let platform
 for(const name of ['Ubuntu','Windows','Android']){
   const b=button(name,()=>{
     platform=name
     for(const choice of controls.children)choice.setAttribute('aria-pressed',String(choice===b))
     guide.textContent=name==='Android'?L('devices.installAndroid'):L('devices.installDesktop')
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
       status.textContent=L('updates.verifying')
     }
     const r=await network.call(op,value?.()).catch(()=>({error:L('common.retryError')}))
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
 const download=action(L('devices.download'),'downloadClient',()=>platform==='Android'?'android':platform==='Ubuntu'?'linux':'win32',L('devices.saved'))
 const local=action(L('devices.locate'),'installer',()=>platform,L('devices.located'))
 const line=el('div',null,'actions')
 const cancel=button(L('updates.cancel'),()=>network.call('cancelUpdate'))
 line.append(download,local,cancel)
 function renderTransfer(){
   for(const b of [...controls.children,download,local])b.disabled=clientTransfer
   cancel.hidden=!clientTransfer
   local.hidden=clientTransfer
 }
 status.reset=renderTransfer
 renderTransfer()
 status.id='setupStatus'
 const extra=el('details',null,'setup-extra')
 extra.append(el('summary',L('devices.clients')),controls,guide,line,status)
 content.append(pairView.offer(),joined,extra)
}
network.onClientProgress(pct=>{
 const status=$('#setupStatus')
 if(status)status.textContent=L('updates.downloading',{percent:pct})
})

let sessionRequest=0
const sessionDate=value=>value&&Number.isFinite(new Date(value).getTime())?
 new Date(value).toLocaleString(L.locale,{hour12:false}):L('common.unknown')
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
 if(!current.textContent)current.textContent=L('common.checking')
 const result=await network.call('identitySessions').catch(()=>({error:L('session.unavailable')}))
 if(seq!==sessionRequest)return
 $('#checkSessions').disabled=false
 list.replaceChildren()
 list.hidden=true
 $('#logoutRow').hidden=!!result.login
 if(result.login||result.error||!Array.isArray(result.sessions)){
   sessionUntil=Date.now()+60000
   current.textContent=result.error||L('session.signedOut')
   return
 }
 const duration=result.remembered?L('session.remembered'):L('session.temporary')
 current.textContent=L('session.expiry',{session:result.name+' · '+duration,time:sessionDate(result.expires)})
 list.hidden=false
 list.append(el('strong',L('session.others')))
 if(!result.sessions.length)list.append(el('small',L('session.empty')))
 for(const s of result.sessions){
   const row=el('div',null,'session-row'),title=el('span',s.label)
   title.append(el('small',L('session.used',{lastUsed:sessionDate(s.lastUsed),expires:sessionDate(s.expires)})))
   const remove=button(L('session.revoke'),async()=>{
     remove.disabled=true
     const r=await network.call('revokeSession',s.id).catch(()=>({error:L('session.revokeFailed')}))
     remove.disabled=false
     if(r.error)notify(r.error)
     if(r.ok)showSessions(true)
   },'danger')
   row.append(title,remove)
   list.append(row)
 }
 if(result.more)list.append(el('small',L('session.viewAll')))
}
$('#checkSessions').onclick=showSessions

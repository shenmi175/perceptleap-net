// UI preferences only. Searches, addresses and the selected device never persist.
const layoutPrefs=(()=>{
 const key='isletlink.layout.v1'
 let saved={}
 try{const v=JSON.parse(localStorage.getItem(key));if(v&&typeof v==='object')saved=v}catch{}
 function put(name,value){
   saved[name]=value
   try{localStorage.setItem(key,JSON.stringify(saved))}catch{}
 }
 if(saved.map===true)$('#layoutToggle').click()
 if([1,60,360,1440].includes(saved.minutes))document.querySelector('[data-minutes="'+saved.minutes+'"]').click()
 $('#layoutToggle').addEventListener('click',()=>put('map',$('#branches').classList.contains('map')))
 $('#period').addEventListener('click',e=>{if(e.target.dataset.minutes)put('minutes',Number(e.target.dataset.minutes))})
 if(['ms','loss','on'].includes(saved.spark))$('#sparkMode').value=saved.spark
 $('#sparkMode').addEventListener('change',()=>put('spark',$('#sparkMode').value))
 return {put}
})()
const commands=(()=>{
 const box=$('#commands'),query=$('#commandQuery'),list=$('#commandList')
 let entries=[],index=0
 const open=()=>{
   if(document.body.classList.contains('welcome')||busy||document.querySelector('dialog[open]'))return
   query.value='';box.showModal();paint();query.focus()
 }
 const close=()=>box.close()
 function select(i){
   if(!entries.length)return
   index=(i+entries.length)%entries.length
   for(const [pos,option] of [...list.children].entries())option.setAttribute('aria-selected',String(pos===index))
   const option=list.children[index]
   query.setAttribute('aria-activedescendant',option.id)
   option.scrollIntoView({block:'nearest'})
 }
 function paint(){
   const q=query.value.trim().toLowerCase()
   const devices=manager.list().sort(shortcuts.rank)
   if(data.self?.nodeId)devices.unshift(manager.merge(data.self))
   entries=devices.filter(n=>n.nodeId&&[n.name,n.note,n.ip,n.dns,...n.addresses||[]].join(' ').toLowerCase().includes(q))
     .map(n=>({name:n.name,info:[n.nodeId===data.self?.nodeId?L('common.self'):presence(n),n.ip].filter(Boolean).join(' · '),id:n.nodeId,ip:n.ip}))
   const actions=[
     [L('common.network'),()=>{page('home');privateServices.show(false)}],
     [L('common.services'),()=>{page('home');privateServices.show(true)}],
     [L('settings.audit'),securityEvents.open],
     ...($('#accessMatrix').hidden?[]:[[L('common.policy'),()=>fleet.matrix()]]),[L('common.overview'),()=>page('overview')],[L('search.health'),networkHealth.open],
     [L('common.addDevice'),()=>openPanel('addDevice')],[L('settings.trayQuick'),()=>$('#miniOpen').click()],
     ...Array.from(document.querySelectorAll('[data-section]:not([hidden])'),b=>[L('search.setting',{title:b.textContent.trim()}),()=>{section(b.dataset.section);page('settings')}])
   ]
   entries.push(...[...settingsView.find(q),...actions.filter(([name])=>name.toLowerCase().includes(q))].map(([name,run])=>({name,info:L('search.action'),run})))
   query.removeAttribute('aria-activedescendant')
   list.replaceChildren(...entries.map((v,i)=>{
     const row=el('div')
     row.id='cmd-'+i;row.setAttribute('role','option')
     row.append(icon(v.run?'direct':'devices'),el('strong',v.name),el('small',v.info))
     row.onpointermove=()=>{if(index!==i)select(i)}
     row.onclick=()=>execute(i)
     return row
   }))
   if(entries.length)select(0)
   else list.append(el('p',L('search.empty')))
 }
 async function execute(i,copyIP=false){
   const item=entries[i]
   if(!item)return
   if(item.run){if(!copyIP){close();item.run()}return}
   const n=manager.current(item.id)
   if(!n||n.ip!==item.ip){paint();return}
   if(copyIP){
     if(!n.ip)return
     const r=await network.call('copy',n.ip).catch(()=>null)
     close();notify(r?.ok?L('common.copied',{text:n.ip}):L('search.stale'))
     return
   }
   close();page('home')
   $('#find').value='';$('#scope').value=$('#filter').value='all'
   if($('#order').value==='pins')$('#order').value='online'
   devices();details(n)
   if(!matchMedia('(max-width:849px)').matches){
     const row=Array.from(document.querySelectorAll('.peer')).find(x=>x.dataset.id===n.nodeId)
     ;(row?.querySelector('.rowname')||$('#collapse')).focus()
   }
 }
 query.oninput=paint
 query.onkeydown=e=>{
   if(e.isComposing)return
   if(['ArrowDown','ArrowUp','Enter'].includes(e.key)){
     e.preventDefault()
     if(e.key==='Enter')execute(index,e.ctrlKey)
     else select(index+(e.key==='ArrowDown'?1:-1))
   }
 }
 box.onclose=()=>{if(box.open)return;query.value='';entries=[];list.replaceChildren()}
 $('#commandOpen').onclick=open
 $('#commandClose').onclick=close
 $('#miniOpen').onclick=async()=>{const r=await network.call('mini');if(r?.error)notify(r.error)}
 $('#monitorSettings').onclick=()=>{section('automation');page('settings');$('#smart').focus()}
 $('#filterMenu').ontoggle=e=>$('#filterButton').setAttribute('aria-expanded',String(e.newState==='open'))
 document.addEventListener('keydown',e=>{
   if(e.isComposing||e.defaultPrevented||document.body.classList.contains('welcome'))return
   if(e.ctrlKey&&e.code==='KeyK'){e.preventDefault();if(!box.open)open();return}
   if(view!=='home'||document.querySelector('dialog[open],:popover-open'))return
   const search=e.target===$('#find')
   if(!search&&!e.target.matches('.rowname'))return
   const rows=Array.from(document.querySelectorAll('#list .rowname'))
   if(search&&e.key==='Enter'){e.preventDefault();rows[0]?.click();return}
   if(!['ArrowDown','ArrowUp'].includes(e.key))return
   e.preventDefault()
   const pos=rows.indexOf(e.target)+(e.key==='ArrowDown'?1:-1)
   if(pos<0)$('#find').focus()
   else rows[Math.min(pos,rows.length-1)]?.focus()
 })
 return {open,close}
})()

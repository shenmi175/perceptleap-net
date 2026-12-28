function setupBackup(prefs){
 const root=document.querySelector('#backupPanel')
 if(!prefs.configured)return
 root.hidden=false
 const el=name=>root.querySelector('[name="'+name+'"]')
 const message=root.querySelector('p'),points=el('points'),plan=el('plan')
 let generation=0,state,login=false,busy=false,dirty=false,next=0
 plan.addEventListener('input',()=>{dirty=true})
 const when=t=>t?new Date(t*1000).toLocaleString(L.locale,{timeZone:'Asia/Shanghai',hour12:false}):'—'
 const size=n=>n<1048576?L.number(Math.ceil(n/1024))+' KiB':L.number(n/1048576,{minimumFractionDigits:2,maximumFractionDigits:2})+' MiB'
 function render(s,translate=false){
   if(!translate){
     state=s;dirty=false
     plan.hidden=false
     el('enabled').checked=s.enabled
     for(const key of ['keep','period','time'])el(key).value=s[key]
   }
   el('passwords').hidden=s.ready
   el('summary').textContent=L('backup.status',{state:s.enabled?L('common.on'):L('common.off'),size:size(s.used),time:when(s.next)})
   el('refresh').textContent=L('common.refresh')
   points.replaceChildren()
   for(const entry of s.points){
     const row=document.createElement('div'),name=document.createElement('span')
     name.textContent=when(entry.at)
     const detail=document.createElement('small')
     detail.textContent=L('backup.entry',{kind:({manual:L('backup.manual'),scheduled:L('backup.scheduled'),initial:L('backup.initial')})[entry.source],size:size(entry.size)})
     name.append(detail)
     row.append(name)
     for(const [op,title] of [['check',L('backup.preflight')],['export',L('backup.export')]]){
       const b=document.createElement('button')
       b.textContent=title
       b.onclick=()=>run(op,entry.id)
       row.append(b)
     }
     points.append(row)
   }
   const code=s.failureCode||Object.keys(L.v1.backup).find(k=>L.v1.backup[k]===s.failure)
   const reason=code==='busy'?L('backup.failureBusy'):code==='snapshot'?L('backup.failureSnapshot'):s.failure
   message.textContent=reason?L('backup.failure',{reason}):s.points.length?L('backup.lastSuccess',{time:when(s.points[0].at)}):L('backup.empty')
 }
 async function run(op,id,passive=false){
   if(busy||passive&&(dirty||login||Date.now()<next))return
   next=Date.now()+300000
   const current=generation
   const enabled=el('enabled').checked,keep=Number(el('keep').value)
   const input={op,id,passive,login:!passive&&login,revision:state?.revision}
   if(op==='save')Object.assign(input,{enabled,keep,period:Number(el('period').value),time:el('time').value})
   if(op==='manual'||op==='save'){
     const add=op==='manual'||(enabled&&!state.enabled)
     if(add&&!state.ready){
       input.password=el('pass').value
       if(input.password.trim().length<16||input.password!==el('repeat').value){
         message.textContent=L('backup.mismatch')
         return
       }
     }
     const retired=state.points.slice((op==='manual'?state.keep:keep)-Number(add))
     if(retired.length)input.warning=L('backup.retire',{points:L.list(retired.map(p=>when(p.at)))})
   }
   busy=true
   root.inert=!passive
   if(!passive)el('pass').value=el('repeat').value=''
   message.textContent=L('common.processing')
   try{
     const r=await network.call('backup',input)
     if(generation!==current)return
     if(passive&&dirty){message.textContent=L('backup.preserved');return}
     if(r.cancel){message.textContent=L('common.cancelled');return}
     if(!r.ok){
       if(r.denied){root.hidden=true;plan.hidden=true;return}
       login=!!r.login
       plan.hidden=true
       el('summary').textContent=L('common.unknownStatus')
       el('refresh').textContent=login?L('backup.verify'):L('common.retry')
       message.textContent=login?L('backup.verifyHint'):r.error
       return
     }
     login=false
     if(r.saved)message.textContent=L('backup.exported')
     else if(r.checked)message.textContent=L('backup.verified')
     else if(Array.isArray(r.points))render(r)
     else message.textContent=L('errors.backupUnknown')
   }finally{busy=false;root.inert=false}
 }
 for(const [name,op] of [['refresh','status'],['save','save'],['manual','manual']])el(name).onclick=()=>run(op)
 const sync=()=>!root.hidden&&run('status',undefined,true)
 sync.clear=()=>{
   root.hidden=false
   generation++;state=null;login=false;dirty=false;next=0
   el('pass').value=el('repeat').value=''
   plan.hidden=true;points.replaceChildren()
   el('summary').textContent=L('backup.scope')
   el('refresh').textContent=L('backup.list')
   message.textContent=L('backup.restricted')
 }
 L.onChange(()=>{
   if(busy||root.hidden)return
   if(state&&!plan.hidden)render(state,true)
   else if(login){message.textContent=L('backup.verifyHint');el('refresh').textContent=L('backup.verify')}
   else {el('summary').textContent=L('backup.scope');el('refresh').textContent=L('backup.list');message.textContent=L('backup.restricted')}
 })
 return sync
}

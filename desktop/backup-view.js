function setupBackup(prefs){
 const root=document.querySelector('#backupPanel')
 if(!prefs.configured)return
 root.hidden=false
 const el=name=>root.querySelector('[name="'+name+'"]')
 const message=root.querySelector('p'),points=el('points'),plan=el('plan')
 let state,login=false,busy=false
 const when=t=>t?new Date(t*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—'
 const size=n=>n<1048576?Math.ceil(n/1024)+' KiB':(n/1048576).toFixed(2)+' MiB'
 function render(s){
   state=s
   plan.hidden=false
   el('enabled').checked=s.enabled
   for(const key of ['keep','period','time'])el(key).value=s[key]
   el('passwords').hidden=s.ready
   el('summary').textContent=(s.enabled?'已开启':'已关闭')+' · '+size(s.used)+' / 64 MiB · 下次 '+when(s.next)+' (UTC+8)'
   el('refresh').textContent='刷新'
   points.replaceChildren()
   for(const entry of s.points){
     const row=document.createElement('div'),name=document.createElement('span')
     name.textContent=when(entry.at)
     const detail=document.createElement('small')
     detail.textContent=({manual:'手动',scheduled:'定时',initial:'首次'})[entry.source]+' · '+size(entry.size)+' · 格式 v1'
     name.append(detail)
     row.append(name)
     for(const [op,title] of [['check','预检'],['export','导出']]){
       const b=document.createElement('button')
       b.textContent=title
       b.onclick=()=>run(op,entry.id)
       row.append(b)
     }
     points.append(row)
   }
   message.textContent=s.failure?'上次未完成 · '+s.failure:s.points.length?'最近成功 '+when(s.points[0].at)+' · 建议导出到其他设备。':'暂无恢复点。首次开启会立即备份。'
 }
 async function run(op,id){
   if(busy)return
   const enabled=el('enabled').checked,keep=Number(el('keep').value)
   const input={op,id,login,revision:state?.revision}
   if(op==='save')Object.assign(input,{enabled,keep,period:Number(el('period').value),time:el('time').value})
   if(op==='manual'||op==='save'){
     const add=op==='manual'||(enabled&&!state.enabled)
     if(add&&!state.ready){
       input.password=el('pass').value
       if(input.password.trim().length<16||input.password!==el('repeat').value){
         message.textContent='请两次输入相同的恢复口令，至少 16 个字符。'
         return
       }
     }
     const retired=state.points.slice((op==='manual'?state.keep:keep)-Number(add))
     if(retired.length)input.warning='将淘汰 '+retired.map(p=>when(p.at)).join('、')+'。'
   }
   busy=true
   root.inert=true
   el('pass').value=el('repeat').value=''
   message.textContent='正在处理…'
   try{
     const r=await network.call('backup',input)
     if(r.cancel){message.textContent='操作已取消。';return}
     if(!r.ok){
       login=!!r.login
       plan.hidden=true
       el('summary').textContent='状态未知'
       el('refresh').textContent=login?'验证账号':'重试'
       message.textContent=login?'请验证管理员账号。':r.error
       return
     }
     login=false
     if(r.saved)message.textContent='加密包已导出。请在异机完成解密预检。'
     else if(r.checked)message.textContent='服务器文件大小与摘要一致。解密和数据库校验需在离线端执行。'
     else render(r)
   }finally{busy=false;root.inert=false}
 }
 for(const [name,op] of [['refresh','status'],['save','save'],['manual','manual']])el(name).onclick=()=>run(op)
}

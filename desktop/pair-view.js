const pairView=(()=>{
 const call=(op,fields={})=>network.call('pair',{op,...fields}).catch(()=>({code:'unreachable',error:'暂时无法连接配对服务。'}))
 const primary=$('#setPrimary'),hint=$('#primaryState')
 let current=false,changing=false,stopWatch,onClose,recovery,serial=0
 const temporary=r=>['dns','timeout','unreachable','failed','offline','locked','limit','busy'].includes(r.code)
 function watch(fn){
   stopWatch?.()
   let stopped=false
   stopWatch=()=>{stopped=true;network.call('stopPolling').catch(()=>{})}
   async function tick(delay){
     if(stopped||!await network.call('pairDelay',delay).catch(()=>false))return
     if(stopped||!modal.open)return
     const result=await fn()
     if(!stopped&&result!==false)tick(Number.isFinite(result)?result:2500)
   }
   tick(1000)
 }
 modal.addEventListener('close',()=>{
   stopWatch?.()
   onClose?.()
   onClose=null
 })
 function describe(r){
   recovery=null
   current=!!r.primary
   showRotation(current?r.rotation:null)
   primary.textContent=current?'取消主设备':r.assigned?'改用本机':'设为主设备'
   hint.textContent=current?'本机为主设备 · '+r.number:r.assigned?'已有主设备，重新登录可将授权转移到本机。':'每个账号一台主设备，设置时需要重新登录。'
 }
 let cachedKey='',until=0
 function invalidate(){
   serial++;until=0;cachedKey='';current=false;recovery=null
   primary.disabled=true;primary.textContent='设为主设备'
   hint.textContent='';showRotation(null)
 }
 async function status(){
   const key=JSON.stringify([data.siteId,data.self?.nodeId,data.account,data.state])
   if(key===cachedKey&&Date.now()<until)return
   if(changing)return
   if(key!==cachedKey)invalidate()
   cachedKey=key;until=Date.now()+60000
   const request=++serial
   if(!data.self?.nodeId||data.state!=='Running'){
     current=false
     primary.disabled=true
     hint.textContent='请先连接本机。'
     return
   }
   primary.disabled=true
   const r=await call('primaryStatus')
   if(request===serial&&!changing){
     primary.disabled=false
     if(r.ok)describe(r)
     else{
       until=0
       recovery=r.login?manager.authorize:status
       primary.textContent=r.login?'登录账号':'重试'
       hint.textContent=r.error||'暂时无法获取主设备状态。'
     }
   }
 }
 primary.onclick=async()=>{
   if(recovery)return recovery()
   until=0;serial++
   changing=primary.disabled=true
   hint.textContent=current?'正在核对设备…':'请重新登录确认身份…'
   const r=await call(current?'unsetPrimary':'setPrimary')
   changing=primary.disabled=false
   if(r.error||r.login){
     hint.textContent=r.error||'请重新登录确认身份。'
     if(r.login){recovery=manager.authorize;primary.textContent='登录账号'}
     return
   }
   if(r.cancel){await status();return}
   describe(r)
   if(r.primary)status()
   manager.sync(true)
 }
 function stages(box,index){
   const progress=el('ol',null,'pair-stages')
   progress.setAttribute('aria-label','配对进度')
   for(const [i,label] of ['已生成','待确认','已批准','已上线'].entries()){
     const li=el('li',(i<index?'✓ ':'')+label)
     if(i===index)li.setAttribute('aria-current','step')
     progress.append(li)
   }
   box.querySelector('.pair-stages')?.remove()
   box.prepend(progress)
 }
 function offer(){
   content.querySelector('.join-login')?.removeAttribute('hidden')
   const box=el('div',null,'pair-block')
   const title=el('strong','设备配对')
   const note=el('small','仅授予组网访问，不传递登录会话。')
   const issue=button('生成配对码',async()=>{
     issue.disabled=true
     const r=await call('issue')
     issue.disabled=false
     if(!box.isConnected||!modal.open){if(r.ok)call('cancel',{ref:r.invite});return}
     if(!r.ok){note.textContent=r.error||'请先登录主设备。';return}
     host(box,r)
   },'primary')
   const settings=button('设置主设备',()=>{modal.close();page('settings');section('identity');primary.scrollIntoView({block:'center'})})
   issue.hidden=true
   settings.hidden=true
   call('primaryStatus').then(r=>{
     if(!box.isConnected)return
     issue.hidden=!r.primary
     settings.hidden=!!r.primary
     if(!r.ok){
       settings.textContent=r.login?'登录账号':'重试'
       settings.onclick=()=>{if(r.login){modal.close();manager.authorize()}else box.replaceWith(offer())}
     }else if(r.assigned&&!r.primary)settings.textContent='查看主设备设置'
     const login=content.querySelector('.join-login')
     if(login){
       const action=login.querySelector('button')
       action.classList.toggle('primary',!r.primary)
       if(r.primary){
         title.textContent='用这台主设备批准加入'
         note.textContent='生成链接，在新电脑粘贴后回到这里确认。无需在新电脑登录。'
         if(box.parentElement===content)content.prepend(box)
       }
     }
     if(!r.primary)note.textContent=r.error||(r.assigned?'也可在已有主设备上生成配对码。':'只有需要批准其他电脑加入时，才需设置主设备。')
   })
   box.append(title,note,issue,settings)
   return box
 }
 let watchId=0,onState
 network.onPairState(event=>{if(event.id===watchId)onState?.(event)})
 function poll(op,until,progress,receive,finish,fields={}){
   stopWatch?.()
   const id=++watchId
   const end=Number.isFinite(until)?until:Date.now()+300000
   stopWatch=()=>{onState=null;network.call('stopPolling').catch(()=>{})}
   onState=async({result:r,expired,delay})=>{
     if(!progress.isConnected||!modal.open)return stopWatch()
     if(expired){stopWatch();finish('配对已过期，请重新生成配对码。');return}
     if(!r?.ok){
       if(!r||!temporary(r)){stopWatch();finish(r?.error||'配对已结束。');return}
       progress.textContent=r.error+' '+Math.ceil(delay/1000)+' 秒后重试'
       return
     }
     progress.textContent='剩余 '+Math.max(0,Math.ceil((end-Date.now())/1000))+' 秒'
     const listener=onState
     if(await receive(r)===false&&listener===onState)stopWatch()
   }
   network.call('watchPair',{id,op,until:end,...fields}).catch(()=>{if(id===watchId&&onState)finish('配对服务暂不可用。')})
 }
 function approved(box,id){
   stopWatch?.();onClose=null
   const state=el('strong','已批准，等待设备上线')
   box.replaceChildren(state);stages(box,2);state.setAttribute('role','status')
   if(!id){box.append(el('small','暂未获取节点编号，请在设备列表核对。'));return}
   const owner=data.self?.nodeId,site=data.siteId,deadline=Date.now()+60000
   watch(async()=>{
     await refresh()
     if(!state.isConnected)return false
     if(site!==data.siteId||owner!==data.self?.nodeId||Date.now()>deadline){
       state.textContent='已批准，上线待确认。请查看设备列表。';return false
     }
     if(data.state==='Running'&&!data.stale&&data.self?.online&&data.peers?.some(n=>n.nodeId===id&&n.online)){
       state.textContent='已批准，新设备已上线';stages(box,3);return false
     }
   })
 }
 function host(box,invitation){
   content.querySelector('.join-login')?.setAttribute('hidden','')
   onClose=()=>call('cancel',{ref:invitation.invite})
   const note=el('small'),actions=el('div',null,'actions')
   const cancel=button('取消配对',async()=>{
     const r=await call('cancel',{ref:invitation.invite})
     if(r.ok){onClose=null;stopWatch();box.replaceWith(offer())}else notify(r.error)
   })
   const copy=button('复制配对链接',async()=>{
     const r=await call('copyLink')
     notify(r.ok?'已复制，请通过可信渠道发送。':r.error)
   })
   actions.append(copy,cancel)
   box.replaceChildren(el('strong','主设备编号'),el('code',invitation.target),
     el('div',invitation.code.slice(0,4)+'-'+invitation.code.slice(4),'pair-digits'),note,actions)
   let requested=false,submitting=false,reconcile=null
   const progress=el('small')
   box.append(progress);stages(box,0)
   function remaining(){
     const s=Math.max(0,Math.ceil((invitation.until-Date.now())/1000))
     note.textContent='等待新电脑 · '+Math.floor(s/60)+':'+String(s%60).padStart(2,'0')+' 后失效'
   }
   remaining()
   poll('pending',invitation.until,progress,r=>{
     if(submitting)return
     if(r.state==='approved'){approved(box,r.nodeId);return false}
     if(['failed','rejected'].includes(r.state)){
       onClose=null
       box.replaceChildren(el('strong',({approved:'已批准，等待设备上线',failed:'注册失败，请重新生成配对码。',rejected:'请求已拒绝或核对次数已用完。'})[r.state]))
       box.append(offer());return false
     }
     if(r.state==='ended'){onClose=null;box.replaceChildren(el('p','配对已结束，请重新生成。'),offer());return false}
     if(r.state==='waiting'){remaining();return}
     if(r.state==='requested'&&reconcile){reconcile();reconcile=null}
     if(r.state!=='requested'||requested)return
     requested=true
     const input=el('input')
     input.inputMode='numeric';input.maxLength=6;input.placeholder='输入新电脑显示的 6 位数字'
     input.setAttribute('aria-label','核对数字')
     const approve=button('允许加入',()=>decide('approve'),'primary')
     const reject=button('拒绝',()=>decide('reject'),'danger')
     approve.disabled=true
     input.oninput=()=>{
       approve.disabled=!/^\d{6}$/.test(input.value)
       note.textContent=''
     }
     async function decide(op){
       if(reject.disabled||submitting)return
       submitting=true
       input.disabled=approve.disabled=reject.disabled=true
       note.textContent=op==='approve'?'正在核对授权并提交请求…':'正在拒绝请求…'
       approve.textContent=op==='approve'?'正在批准…':'允许加入'
       const result=await call(op,{ref:r.ref,match:input.value})
       submitting=false
       if(!input.isConnected)return
       if(result.ok){
         if(op==='approve'){approved(box,result.nodeId);return}
         onClose=null
         stopWatch()
         box.replaceChildren(el('strong','已拒绝请求'),offer())
         await refresh()
       }else if(temporary(result)&&result.code!=='locked'){
         note.textContent='提交结果待确认，正在查询服务端…'
         reconcile=()=>{
           input.disabled=reject.disabled=false;approve.disabled=!/^\d{6}$/.test(input.value)
           approve.textContent='允许加入';note.textContent='请求仍待处理，请再次核对后确认。'
         }
       }else{
         input.disabled=reject.disabled=false
         approve.textContent='允许加入'
         approve.disabled=!/^\d{6}$/.test(input.value)
         note.textContent=result.cancel?'尚未批准，可继续核对或拒绝。':result.error||'未能完成操作，请重试。'
       }
     }
     note.textContent=''
     note.setAttribute('role','status')
     actions.replaceChildren(reject,approve)
     box.replaceChildren(el('strong',r.name+' · '+(r.os==='win32'?'Windows':'Linux')),
       el('small','只批准自己正在操作的电脑。新设备可按当前策略访问同账号的个人设备。'),input,note,progress,actions)
     stages(box,1);input.focus()
   },message=>{
     onClose=null
     box.replaceChildren(el('p',message),offer())
   },{invite:invitation.invite})
 }
 function retry(){
   panel('设备配对')
   const target=el('input'),code=el('input')
   target.placeholder='主设备编号@组网域名 或完整配对链接'
   code.placeholder='临时配对码'
   target.oninput=()=>code.hidden=target.value.trim().startsWith('isletlink://')
   const go=button('请求配对',async()=>{
     go.disabled=true
     go.textContent='正在请求配对…'
     const r=await call('reserve',{target:target.value,code:code.value})
     go.disabled=false
     go.textContent='请求配对'
     if(!go.isConnected||!modal.open){if(r.ok)call('withdraw');return}
     if(!r.ok){notify(r.error||'已取消配对。');return}
     showGuest(r)
   },'primary')
   content.append(target,code,go)
 }
 async function attach(){
   panel('设备配对')
   content.append(el('p','正在发送本机注册请求…'))
   showGuest(await call('attach'))
 }
 function showGuest(r){
   if(!modal.open){if(r.ok)call('withdraw');return}
   if(!r.ok){content.replaceChildren(el('p',r.error||'配对失败'),button('重新配对',retry));return}
   onClose=()=>call('withdraw')
   const cancel=button('撤回请求',async()=>{
     const result=await call('withdraw')
     if(!result.ok){notify(result.error);return}
     onClose=null
     modal.close()
   })
   content.replaceChildren(el('p','请在主设备上输入下方数字并批准。不要将数字发给他人。'),el('div',r.match,'pair-digits'),cancel)
   const progress=el('small')
   content.append(progress)
   function finish(message){
     onClose=null
     content.replaceChildren(el('p',message),button('重新配对',retry))
   }
   poll('poll',r.until,progress,async next=>{
     if(next.state==='approved'){onClose=null;modal.close();notify('配对成功，正在连接网络。');await refresh();return false}
     if(!next.ok||['failed','rejected'].includes(next.state)){
       finish(next.state==='rejected'?'主设备已拒绝':'注册失败，请重新配对。')
       return false
     }
   },finish)
 }
 return {offer,retry,attach,status,invalidate}
})()

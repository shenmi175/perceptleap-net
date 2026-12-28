const pairView=(()=>{
 const call=(op,fields={})=>network.call('pair',{op,...fields}).catch(()=>({code:'unreachable',error:L('pairing.serviceUnavailable')}))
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
 let clearCode=()=>{}
 network.onPairLock?.(()=>clearCode(L('pairing.locked')))
 modal.addEventListener('close',()=>{
   clearCode('')
   stopWatch?.()
   onClose?.()
   onClose=null
 })
 function describe(r){
   recovery=null
   current=!!r.primary
   showRotation(current?r.rotation:null)
   primary.textContent=current?L('pairing.unset'):r.assigned?L('pairing.transfer'):L('settings.setPrimary')
   hint.textContent=current?L('pairing.primary'):r.assigned?L('pairing.transferHint'):L('pairing.primaryHint')
 }
 let cachedKey='',until=0
 function invalidate(){
   serial++;until=0;cachedKey='';current=false;recovery=null
   primary.disabled=true;primary.textContent=L('settings.setPrimary')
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
     hint.textContent=L('pairing.connectFirst')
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
       primary.textContent=r.login?L('pairing.signIn'):L('common.retry')
       hint.textContent=r.error||L('pairing.unavailable')
     }
   }
 }
 primary.onclick=async()=>{
   if(recovery)return recovery()
   until=0;serial++
   changing=primary.disabled=true
   hint.textContent=current?L('pairing.checking'):L('pairing.signingIn')
   const r=await call(current?'unsetPrimary':'setPrimary')
   changing=primary.disabled=false
   if(r.error||r.login){
     hint.textContent=r.error||L('pairing.verify')
     if(r.login){recovery=manager.authorize;primary.textContent=L('pairing.signIn')}
     return
   }
   if(r.cancel){await status();return}
   describe(r)
   if(r.primary)status()
   manager.sync(true)
 }
 function stages(box,index){
   const progress=el('ol',null,'pair-stages')
   progress.setAttribute('aria-label',L('pairing.progress'))
   for(const [i,label] of [L('pairing.generated'),L('common.pending'),L('pairing.approved'),L('pairing.online')].entries()){
     const li=el('li',(i<index?'✓ ':'')+label)
     if(i===index)li.setAttribute('aria-current','step')
     progress.append(li)
   }
   box.querySelector('.pair-stages')?.remove()
   box.prepend(progress)
 }
 function offer(){
   const box=el('div',null,'pair-block')
   const progress=el('small',L('pairing.generating'))
   progress.setAttribute('role','status')
   box.append(progress)
   async function issue(){
     if(!box.isConnected||!modal.open)return
     box.replaceChildren(progress)
     progress.textContent=L('pairing.generating')
     const timer=setTimeout(()=>{progress.textContent=L('pairing.waiting')},3000)
     const r=await call('issue')
     clearTimeout(timer)
     if(!box.isConnected||!modal.open){if(r.ok)call('cancel',{ref:r.invite});return}
     if(r.ok){host(box,r);return}
     progress.textContent=r.error||L('pairing.failed')
     if(r.code==='primary'||r.login)box.append(button(L('pairing.primarySettings'),()=>{
       modal.close();page('settings');section('identity');primary.scrollIntoView({block:'center'})
     },'link'))
     else box.append(button(L('common.retry'),issue))
   }
   queueMicrotask(()=>{const extra=content.querySelector('.setup-extra');if(extra)extra.hidden=false;issue()})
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
     if(expired){stopWatch();finish(L('pairing.expired'));return}
     if(!r?.ok){
       if(!r||!temporary(r)){stopWatch();finish(r?.error||L('pairing.ended'));return}
       progress.textContent=L('pairing.retryAfter',{message:r.error,count:Math.ceil(delay/1000)})
       return
     }
     progress.textContent=op==='pending'&&r.state==='waiting'?'':L('pairing.seconds',{count:Math.max(0,Math.ceil((end-Date.now())/1000))})
     const listener=onState
     if(await receive(r)===false&&listener===onState)stopWatch()
   }
   network.call('watchPair',{id,op,until:end,...fields}).catch(()=>{if(id===watchId&&onState)finish(L('pairing.serviceOffline'))})
 }
 function approved(box,id,os,invite){
   content.querySelector('.feedback')?.remove()
   stopWatch?.();onClose=null
   const state=el('strong',L('pairing.waitingDevice'))
   box.replaceChildren(state);stages(box,2);state.setAttribute('role','status')
   if(os==='server'){
     state.textContent=L('pairing.waitingAgent')
     const progress=el('small')
     box.append(progress)
     const finish=()=>{
       state.textContent=L('pairing.unconfirmedServer')
       progress.textContent=L('pairing.checkAgent')
       fleet.sync(true)
     }
     poll('pending',Date.now()+120000,progress,r=>{
       if(r.state==='starting')return
       if(r.state!=='online'||!r.nodeId){finish();return false}
       stages(box,3)
       state.textContent=L('pairing.joined',{name:r.name})
       progress.textContent=L('pairing.viewDetails')
       fleet.sync(true)
       return false
     },finish,{invite,followServer:true})
     return
   }
   if(!id){box.append(el('small',L('pairing.missingId')));return}
   const owner=data.self?.nodeId,site=data.siteId,deadline=Date.now()+60000
   watch(async()=>{
     await refresh()
     if(!state.isConnected)return false
     if(site!==data.siteId||owner!==data.self?.nodeId||Date.now()>deadline){
       state.textContent=L('pairing.pending');return false
     }
     if(data.state==='Running'&&!data.stale&&data.self?.online&&data.peers?.some(n=>n.nodeId===id&&n.online)){
       state.textContent=L('pairing.connected');stages(box,3);return false
     }
   })
 }
 function host(box,invitation){
   onClose=()=>call('cancel',{ref:invitation.invite})
   const note=el('small'),actions=el('div',null,'actions')
   const cancel=button(L('audit.cancelPair'),async()=>{
     const r=await call('cancel',{ref:invitation.invite})
     if(r.ok){onClose=null;stopWatch();modal.close()}else notify(r.error)
   })
   const copy=button(L('pairing.copy'),async()=>{
     const r=await call('copyGroup')
     notify(r.ok?L('pairing.copied'):r.error)
   })
   actions.append(copy,cancel)
   const codes=el('div',null,'pair-codes')
   if(invitation.qr){
     const canvas=el('canvas'),rows=invitation.qr,size=rows.length+8
     canvas.width=canvas.height=size*5
     canvas.setAttribute('aria-label',L('pairing.scan'))
     const ctx=canvas.getContext('2d')
     ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height)
     ctx.fillStyle='#000'
     rows.forEach((row,y)=>[...row].forEach((bit,x)=>{if(bit==='1')ctx.fillRect((x+4)*5,(y+4)*5,5,5)}))
     codes.append(canvas)
   }
   codes.append(el('code',invitation.group,'group-code'))
   box.replaceChildren(codes,note,actions)
   clearCode('')
   const timeout=setTimeout(()=>clearCode(L('pairing.invalid')),Math.max(0,invitation.until-Date.now()))
   clearCode=message=>{
     clearTimeout(timeout)
     codes.replaceChildren(el('small',message))
     copy.remove()
     clearCode=()=>{}
   }
   let requested=false,submitting=false,reconcile=null
   const progress=el('small')
   box.append(progress);stages(box,0)
   function remaining(){
     const s=Math.max(0,Math.ceil((invitation.until-Date.now())/1000))
     note.textContent=L('pairing.countdown',{minutes:Math.floor(s/60),seconds:String(s%60).padStart(2,'0')})
   }
   remaining()
   poll('pending',invitation.until,progress,r=>{
     if(submitting)return
     if(r.reserved||r.state!=='waiting')clearCode(L('pairing.used'))
     if(r.state==='uncertain'){onClose=null;box.replaceChildren(el('strong',L('pairing.unknown')));return false}
     if(r.state==='approved'){approved(box,r.nodeId,r.os,invitation.invite);return false}
     if(['failed','rejected'].includes(r.state)){
       onClose=null
       box.replaceChildren(el('strong',({approved:L('pairing.waitingDevice'),failed:L('pairing.registrationFailed'),rejected:L('pairing.rejected')})[r.state]))
       box.append(button(L('pairing.retry'),()=>box.replaceWith(offer())));return false
     }
     if(r.state==='ended'){onClose=null;box.replaceChildren(el('p',L('pairing.ended')),button(L('pairing.retry'),()=>box.replaceWith(offer())));return false}
     if(r.state==='waiting'){remaining();return}
     if(r.state==='requested'&&reconcile){reconcile();reconcile=null}
     if(r.state!=='requested'||requested)return
     requested=true
     content.querySelector('.feedback')?.remove()
     const extra=content.querySelector('.setup-extra');if(extra)extra.hidden=true
     const approve=button(L('pairing.approve'),()=>decide('approve'),'primary')
     const reject=button(L('audit.denied'),()=>decide('reject'),'danger')
     async function decide(op){
       if(reject.disabled||submitting)return
       submitting=true
       approve.disabled=reject.disabled=true
       note.textContent=op==='approve'?L('pairing.submitting'):L('pairing.rejecting')
       approve.textContent=op==='approve'?L('pairing.approving'):L('pairing.approve')
       const result=await call(op,{ref:r.ref,server:r.os==='server'})
       submitting=false
       if(!approve.isConnected)return
       if(result.ok){
         if(op==='approve'){approved(box,result.nodeId,r.os,invitation.invite);return}
         onClose=null
         stopWatch()
         box.replaceChildren(el('strong',L('pairing.denied')),button(L('pairing.retry'),()=>box.replaceWith(offer())))
         await refresh()
       }else if(temporary(result)&&result.code!=='locked'){
         note.textContent=L('pairing.checkingResult')
         reconcile=()=>{
           approve.disabled=reject.disabled=false
           approve.textContent=L('pairing.approve');note.textContent=L('pairing.stillPending')
         }
       }else{
         approve.disabled=reject.disabled=false
         approve.textContent=L('pairing.approve')
         note.textContent=result.cancel?L('pairing.awaiting'):result.error||L('pairing.actionFailed')
       }
     }
     note.textContent=''
     note.setAttribute('role','status')
     actions.replaceChildren(reject,approve)
     box.replaceChildren(el('strong',r.name+' · '+(r.os==='server'?(r.kind==='native'?L('pairing.native'):L('pairing.docker')):r.os==='win32'?'Windows':r.os==='android'?'Android':'Linux')),
       el('small',r.kind==='native'?L('pairing.hostHint'):r.os==='server'?L('pairing.mappings',{routes:r.routes||L('common.none')}):L('pairing.reviewHint')),note,progress,actions)
     stages(box,1)
   },message=>{
     onClose=null
     box.replaceChildren(el('p',message),button(L('pairing.retry'),()=>box.replaceWith(offer())))
   },{invite:invitation.invite})
 }
 function retry(){
   panel(L('pairing.join'))
   const target=el('input')
   target.placeholder=L('pairing.paste')
   target.oninput=()=>{
     go.textContent=target.value.trim()?L('pairing.request'):L('pairing.register')
     if(isGroupCode(target.value))go.click()
   }
   const go=button(L('pairing.register'),async()=>{
     if(!target.value.trim()){modal.close();return perform('login')}
     target.disabled=go.disabled=true
     go.textContent=L('pairing.requesting')
     const r=await call('reserve',{target:target.value})
     target.disabled=go.disabled=false
     go.textContent=L('audit.request')
     if(!go.isConnected||!modal.open){if(r.ok)call('withdraw');return}
     if(!r.ok){notify(r.error||L('pairing.cancelled'));return}
     showGuest(r)
   },'primary')
   content.append(el('small',L('pairing.automatic')),target,go)
 }
 async function attach(){
   panel(L('pairing.join'))
   content.append(el('p',L('pairing.submittingDevice')))
   showGuest(await call('attach'))
 }
 function showGuest(r){
   if(!modal.open){if(r.ok)call('withdraw');return}
   if(!r.ok){content.replaceChildren(el('p',r.error||L('audit.failed')),button(L('pairing.retry'),retry));return}
   if(r.state==='approved'){onClose=null;modal.close();notify(L('pairing.resuming'));refresh();return}
   if(r.state==='registering'||r.state==='uncertain'){
     content.replaceChildren(el('p',L('pairing.submitted')),button(L('pairing.query'),attach));return
   }
   if(!r.match){content.replaceChildren(el('p',r.state==='rejected'?L('pairing.refused'):L('pairing.incomplete')),button(L('pairing.retry'),retry));return}
   onClose=()=>call('withdraw')
   const cancel=button(L('pairing.withdraw'),async()=>{
     const result=await call('withdraw')
     if(!result.ok){notify(result.error);return}
     onClose=null
     modal.close()
   })
   content.replaceChildren(el('p',L('pairing.waitingApproval')),cancel)
   const progress=el('small')
   content.append(progress)
   function finish(message){
     onClose=null
     content.replaceChildren(el('p',message),button(L('pairing.retry'),retry))
   }
   poll('poll',r.until,progress,async next=>{
     if(next.state==='approved'){onClose=null;modal.close();notify(L('pairing.success'));await refresh();return false}
     if(next.state==='uncertain'){finish(L('pairing.checkResult'));return false}
     if(!next.ok||['failed','rejected'].includes(next.state)){
       finish(next.state==='rejected'?L('pairing.refused'):L('pairing.startOver'))
       return false
     }
   },finish)
 }
 return {offer,retry,attach,status,invalidate}
})()

function isGroupCode(value){
 return /^[a-z0-9.-]+\/[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}$/i.test(value.trim())
}
function setupServers(prefs){
 const review=document.querySelector('#pairReview')
 network.onPairReview(({id,host,match})=>{
   const accept=review.querySelector('#pairAccept'),back=review.querySelector('#pairBack')
   review.querySelector('#pairReviewTitle').textContent=match?L('setup.approve'):L('setup.confirmSite')
   review.querySelector('#pairHost').textContent=match?L('setup.match',{digits:match}):'https://'+host
   review.querySelector('p').textContent=match?L('setup.verifyHint'):L('setup.confirmHint')
   accept.textContent=match?L('setup.approveAction'):L('setup.pair')
   back.textContent=match?L('setup.review'):L('common.cancel')
   let decided=false
   function decide(action){
     if(decided)return
     decided=true
     review.close()
     network.call('pairDecision',{id,action}).catch(()=>feedback(L('setup.error'),true))
   }
   accept.onclick=()=>decide('approve')
   back.onclick=()=>decide('cancel')
   review.oncancel=e=>{e.preventDefault();decide('cancel')}
   review.showModal()
 })
 const form=document.querySelector('#setup')
 const field=id=>form.querySelector('#'+id)
 const submit=form.querySelector('.primary'),status=form.querySelector('[role=status]')
 const account=field('loginId'),host=field('networkHost'),pin=field('sitePin')
 let mode
 const hint=document.querySelector('#serverHint')
 function updateHint(){
   if(prefs.configured)return
   hint.textContent=mode==='server'?L('setup.initializeHint'):prefs.issuer?L('setup.restore',{host:prefs.host}):L('setup.joinHint')
 }
 function feedback(text,error=false){
   status.textContent=text
   status.classList.toggle('problem',error)
   if(text)status.scrollIntoView({block:'nearest'})
 }
 network.onPairProgress(text=>{if(mode==='pair'&&submit.disabled)feedback(text)})
 function select(next){
   const setup=next==='server'
   const value=account.value.trim()
   const manual=value.includes('/')&&!value.startsWith('https://')
   mode=setup?'server':manual||/^isletlink:\/\//i.test(value)?'pair':'account'
   updateHint()
   form.noValidate=mode==='pair'
   field('accountFields').hidden=account.disabled=setup
   field('serverFields').hidden=host.disabled=pin.disabled=!setup
   field('useServer').textContent=setup?L('setup.back'):L('setup.first')
   submit.textContent=setup?L('setup.verify'):mode==='pair'?L('audit.request'):value?L('common.continueLogin'):L('common.continue')
   status.textContent=''
 }
 account.oninput=()=>{
   select('join')
   if(isGroupCode(account.value)&&!submit.disabled)form.requestSubmit()
 }
 field('useServer').onclick=()=>{
   select(mode==='server'?'join':'server')
   ;(mode==='server'?host:account).focus()
 }
 select(prefs.configured?'server':'join')
 if(prefs.configured){
   document.querySelector('#serverHeading').textContent=L('common.server')
   hint.hidden=true;form.hidden=true;settingsView.site(prefs)
   field('useServer').hidden=true
   host.value=prefs.host
   field('identityHost').value=prefs.issuer
   field('identityHost').parentElement.hidden=false
   host.readOnly=pin.readOnly=true
   pin.value=prefs.fingerprint||L('setup.development')
   field('pinHelp').hidden=submit.hidden=true
 }else{
   document.body.classList.add('welcome')
   L.onChange(()=>{
     if(submit.disabled)updateHint()
     else select(mode)
   })
   if(prefs.issuer){host.value=prefs.host;host.readOnly=true}
 }
 form.onsubmit=async e=>{
   e.preventDefault()
   if(submit.disabled||prefs.configured)return
   if(mode!=='server')select('join')
   const input=mode==='pair'?{mode,target:account.value}:mode==='server'?{mode:'initialize',network:host.value,fingerprint:pin.value}:{account:account.value}
   const controls=[...form.querySelectorAll('button:enabled,input:enabled')]
   controls.forEach(el=>el.disabled=true)
   const pairing=mode==='pair'
   if(pairing)submit.textContent=L('pairing.requesting')
   feedback(pairing?L('pairing.codeCheck'):L('setup.checking'))
   try{
     const result=await network.call('configure',input)
     if(result?.first){host.value=account.value.trim().split('@')[1]||'';select('server')}
     feedback(result?.error||(result?.cancel?L('setup.cancelled'):L('setup.restarting')),!!result?.error)
   }catch{feedback(L('setup.retry'),true)}
   finally{
     if(pairing)submit.textContent=L('audit.request')
     controls.forEach(el=>el.disabled=false)
     const message=status.textContent;select(mode);status.textContent=message
   }
 }
}

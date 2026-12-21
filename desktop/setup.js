function setupServers(prefs){
 const review=document.querySelector('#pairReview')
 network.onPairReview(({id,host,match})=>{
   const accept=review.querySelector('#pairAccept'),back=review.querySelector('#pairBack')
   review.querySelector('#pairReviewTitle').textContent=match?'批准新电脑加入网络？':'确认组网服务器'
   review.querySelector('#pairHost').textContent=match?'核对数字　'+match:'https://'+host
   review.querySelector('p').textContent=match?'请核对新电脑上的六位数字。批准后，它可按网络策略访问同账号的个人设备。':'请核对上方域名。确认后，屿连将验证站点签名并发送配对请求。只在自己的电脑上操作。'
   accept.textContent=match?'确认允许加入':'确认并配对'
   back.textContent=match?'返回核对':'取消'
   let decided=false
   function decide(action){
     if(decided)return
     decided=true
     review.close()
     network.call('pairDecision',{id,action}).catch(()=>feedback('确认失败，请重新配对。',true))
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
 const target=field('pairTarget'),code=field('pairCode')
 let mode
 function feedback(text,error=false){
   status.textContent=text
   status.classList.toggle('problem',error)
   if(text)status.scrollIntoView({block:'nearest'})
 }
 network.onPairProgress(text=>{if(mode==='pair'&&submit.disabled)feedback(text)})
 function enable(){
   for(const [key,inputs] of [['pair',[target,code]],['account',[account]],['server',[host,pin]]]){
     for(const input of inputs)input.disabled=mode!==key
   }
   code.parentElement.hidden=/^isletlink:\/\//i.test(target.value.trim())
   code.required=mode==='pair'&&!code.parentElement.hidden
 }
 function select(next){
   mode=next
   form.noValidate=mode==='pair'
   for(const key of ['pair','account','server']){
     field('use'+key[0].toUpperCase()+key.slice(1)).setAttribute('aria-pressed',String(mode===key))
     field(key+'Fields').hidden=mode!==key
   }
   enable()
   submit.textContent={server:'验证并登录',account:'继续登录',pair:'请求配对'}[mode]
   status.textContent=''
 }
 target.required=true
 target.oninput=enable
 field('usePair').onclick=()=>{select('pair');target.focus()}
 field('useServer').onclick=()=>{select('server');host.focus()}
 field('useAccount').onclick=()=>{select('account');account.focus()}
 select(prefs.configured?'server':'account')
 const hint=document.querySelector('#serverHint')
 if(prefs.configured){
   document.querySelector('#serverHeading').textContent='服务器'
   hint.textContent='登录前会核对站点签名和身份域名。'
   field('accessMode').hidden=true
   host.value=prefs.host
   field('identityHost').value=prefs.issuer
   field('identityHost').parentElement.hidden=false
   host.readOnly=pin.readOnly=true
   pin.value=prefs.fingerprint||'开发环境'
   field('pinHelp').hidden=submit.hidden=true
 }else{
   hint.textContent='屿连 '+prefs.version+' · '+(prefs.issuer?'请用原站点 '+prefs.host+' 的账号验证，原设备身份将保留。':'已有主设备可免登录配对。首台电脑请先配置服务器。')
   if(prefs.issuer){host.value=prefs.host;host.readOnly=true}
 }
 form.onsubmit=async e=>{
   e.preventDefault()
   if(submit.disabled||prefs.configured)return
   const input=mode==='pair'?{mode,target:target.value,code:code.value}:mode==='server'?{mode:'initialize',network:host.value,fingerprint:pin.value}:{account:account.value}
   const controls=[...form.querySelectorAll('button:enabled,input:enabled')]
   controls.forEach(el=>el.disabled=true)
   const pairing=mode==='pair'
   if(pairing)submit.textContent='正在请求配对…'
   feedback(pairing?'请核对组网域名并确认。':'正在验证站点…')
   try{
     const result=await network.call('configure',input)
     if(result?.first){host.value=account.value.trim().split('@')[1]||'';select('server')}
     feedback(result?.error||(result?.cancel?'已取消，未发送请求。':'正在重启屿连…'),!!result?.error)
   }catch{feedback('无法验证站点，请重试。',true)}
   finally{
     if(pairing)submit.textContent='请求配对'
     controls.forEach(el=>el.disabled=false)
     enable()
   }
 }
}

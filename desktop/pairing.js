// Main process only. Renderer never receives signing keys, the pending
// Headscale registration URL, the guest claim ticket or session cookies.
const {app,safeStorage,powerMonitor,clipboard}=require('electron')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {randomBytes}=require('node:crypto')
const {generate,proof,publicKey,parsePair}=require('./pair-keys')
const discovery=require('./discovery')
const site=require('./site')
const store=name=>path.join(app.getPath('userData'),name+'.bin')
const errors={primary:'本机授权已被撤销或转移，请核对主设备。',owner:'无法核实主设备身份，请确认设备在线且未过期。',match:'数字不匹配，请重新核对新设备上的六位数字。',controller:'控制端未完成注册，请检查设备列表后重新配对。',replay:'请求已处理，请刷新状态。',code:'配对码错误、已使用或已过期。',limit:'尝试次数过多，请稍后重试。',ended:'配对已结束，请重新生成配对码。',
  incomplete:'配对链接缺少 # 后的临时码。请重新复制完整链接，或分开输入编号和配对码。',
  dns:'找不到组网域名，请检查 DNS 和网络连接。',timeout:'连接组网服务器超时，请检查网络或代理设置。',unreachable:'无法连接组网服务器，请检查 HTTPS 连接和代理设置。',
  mismatch:'站点签名或指纹不匹配，已停止配对。',proof:'配对签名验证失败，请同步系统时间后重新生成配对码。',
  pairFormat:'请粘贴完整配对链接，或输入 9 位编号@组网域名 和 8 位配对码。',secure:'请解锁系统密钥环后重试。',site:'站点不匹配，请核对组网域名。',
  offline:'请先连接本机并确认设备在线。',locked:'请解锁主设备并将屿连窗口切回前台，再次确认。',busy:'正在验证身份，请稍候。',failed:'配对服务暂时不可用，请刷新重试。'}
function save(name,value){
 if(!safeStorage.isEncryptionAvailable()||(process.platform==='linux'&&safeStorage.getSelectedStorageBackend?.()==='basic_text'))throw Error('secure')
 const tmp=store(name)+'.'+randomBytes(8).toString('hex')
 fs.writeFileSync(tmp,safeStorage.encryptString(JSON.stringify(value)),{mode:0o600,flag:'wx'})
 fs.renameSync(tmp,store(name))
}
function load(name){
 if(!fs.existsSync(store(name)))return
 try{return JSON.parse(safeStorage.decryptString(fs.readFileSync(store(name))))}catch{throw Error('secure')}
}
function forget(name){fs.rmSync(store(name),{force:true})}
function connectionError(e){
 const code=e.cause?.code||e.code
 if(['ENOTFOUND','EAI_AGAIN'].includes(code))return Error('dns')
 if(e.name==='TimeoutError'||['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT'].includes(code))return Error('timeout')
 if(['signature','mismatch','binding','issuer'].includes(e.message))return Error('mismatch')
 return Error('unreachable')
}
async function post(server,body,route='pair'){
 const r=await fetch(server+'/_islet/devices/'+route,{method:'POST',redirect:'error',credentials:'omit',
   signal:AbortSignal.timeout(route==='primary'?25000:10000),headers:{'Content-Type':'application/json','X-Islet-Client':'desktop'},body:JSON.stringify(body)}).catch(e=>{throw connectionError(e)})
 const result=await r.json()
 if(!r.ok||result?.ok!==true)throw Error(errors[result?.error]?result.error:'failed')
 return result
}
async function reserve(input,reviewPair,progress=()=>{}){
 const {network,pin,number,code}=parsePair(input)
 let host
 try{host=site.hostname(network)}catch{throw Error('pairFormat')}
 if(site.server&&site.server!=='https://'+host)throw Error('site')
 if(site.fingerprint&&pin&&pin!==site.fingerprint)throw Error('mismatch')
 if(!await reviewPair(host))return
 progress('正在验证站点签名…')
 const config=await discovery.discover(host,site.fingerprint||pin).catch(e=>{throw connectionError(e)})
 if(!config.enrolled||site.server&&(site.server!==config.server||site.issuer!==config.issuer))throw Error('site')
 progress('正在验证配对码…')
 const key=generate()
 const result=await post(config.server,{action:'reserve',number,code,proof:proof(key,config.server,{op:'reserve',number})})
 if(!/^[0-9a-f]{48}$/.test(result.ticket)||!Number.isSafeInteger(result.until))throw Error('failed')
 save('pair-claim',{key,number,server:config.server,fingerprint:config.fingerprint,ticket:result.ticket,until:result.until,pairVersion:config.pairVersion})
 return config
}
function masterKey(id){
 const record=load('pair-primary')
 if(record&&record.id===id&&record.fingerprint===site.fingerprint)return record.key
}
function pairing(win,net,auth,verifyLogin,confirm,reviewPair){
 const {request}=require('./devices/client')
 let busy=false,locked=false,link,session
 powerMonitor.on('lock-screen',()=>{locked=true;link=null})
 powerMonitor.on('unlock-screen',()=>{locked=false})
 function unlocked(){
   if(locked||powerMonitor.getSystemIdleState(600)==='locked'||!win.isFocused())throw Error('locked')
 }
 async function call(command){
   let r=await request(session||auth.partition,command)
   if(r.login&&session){session=null;r=await request(auth.partition,command)}
   if(r.login&&await auth.renew())r=await request(auth.partition,command)
   return r.login?{error:'请在「账号与帮助」登录本机组网账号。',login:true}:r
 }
 async function primary(input){
   const {op,ref,match}=input
   const s=await net.status(),id=s.self?.nodeId
   if(!id||s.state!=='Running'||s.self.online===false)throw Error('offline')
   if(op!=='pending')await verifyLogin()
   if(op==='setPrimary'){
     unlocked()
     if(!await confirm('将本机设为主设备？','请重新登录同一账号。原主设备将失去授权资格，未完成的配对也会取消。此后仅本机可修改个人设备或批准配对。'))return {cancel:true}
     const key=generate()
     save('pair-next',{key,id,fingerprint:site.fingerprint})
     try{
       const partition=await auth.stepUp()
       if(!partition)return {cancel:true}
       unlocked()
       const result=await request(partition,{action:op,proof:proof(key,site.server,{op,id})})
       if(result.ok){fs.renameSync(store('pair-next'),store('pair-primary'));session=partition}
       return result
     }finally{forget('pair-next')}
   }
   const key=masterKey(id)
   if(op==='primaryStatus'&&!key)return call({action:op,id,pub:''})
   if(!key)return {error:'请在设置中重新验证主设备。'}
   if(['pending','primaryStatus'].includes(op)){
     if(locked||powerMonitor.getSystemIdleState(600)==='locked')throw Error('locked')
   }else unlocked()
   if(op==='unsetPrimary'&&!await confirm('取消本机的主设备资格？','待处理的配对会失效，已接入的设备保留。'))return {cancel:true}
   if(op==='approve'){
     if(typeof match!=='string'||!/^\d{6}$/.test(match))return {error:'请填写新设备上的六位数字。'}
     if(!await reviewPair(null,match))return {cancel:true}
     unlocked()
   }
   const command={action:op,proof:proof(key,site.server,{scope:'pair-v1',op,id,ref,match,invite:op==='pending'?input.invite:undefined})}
   let result
   try{
     result=op==='unsetPrimary'?await call(command):await post(site.server,command,'primary')
   }catch(e){
     if(op!=='primaryStatus'||e.message!=='primary')throw e
     // A different computer may now be primary. Only a logged-in user may
     // inspect that account's assignment or initiate a transfer.
     return call({action:op,id,pub:publicKey(key)})
   }
   if(result.reserved)link=null
   if(result.ok&&['cancel','approve','reject','unsetPrimary'].includes(op))link=null
   if(result.ok&&op==='unsetPrimary'){forget('pair-primary');session=null}
   if(result.ok&&op==='issue'){
     const host=new URL(site.server).hostname
     result.target=result.number+'@'+host
     link={text:'isletlink://pair/'+host+'/'+result.number+'/'+site.fingerprint+'#'+result.code,until:result.until}
     if(/^[a-f0-9]{64}$/.test(site.fingerprint))result.qr=require('./qr')(link.text)
   }
   return result
 }
 async function guest(op){
   const c=load('pair-claim')
   if(!c||c.server!==site.server||c.fingerprint!==site.fingerprint||c.until<=Date.now()){
     forget('pair-claim')
     throw Error('ended')
   }
   const {key,ticket,number}=c
   const cmd={ticket,op}
   if(op==='attach'&&c.pairVersion>=2&&c.attached){
     const check=await guest('poll')
     if(check.match||check.state!=='pending')return check
   }
   if(op==='attach'){
     await verifyLogin()
     const s=await net.status()
     if(s.state!=='NeedsLogin'&&!(s.state==='Stopped'&&!s.siteId))throw Error('offline')
     // A restored connected profile must never donate its cookies to a guest.
     await auth.resetLocal()
     session=null
     const url=s.auth||await net.action('connect',null,s)||(await net.status()).auth
     const authId=url?.split('/').pop()
     if(!authId||!/^hskey-authreq-[\w-]{24}$/.test(authId))throw Error('failed')
     Object.assign(cmd,{authId,retry:c.pairVersion>=2,name:os.hostname().replace(/[^\p{L}\p{N}_.-]/gu,'-').slice(0,64)||'Computer',os:process.platform})
     if(c.pairVersion>=2)save('pair-claim',{...c,attached:true})
   }
   const r=await post(site.server,{number,ticket,action:op,proof:proof(key,site.server,cmd)})
   if(op==='withdraw'||['approved','rejected','failed'].includes(r.state))forget('pair-claim')
   if(r.state==='approved')net.invalidate()
   return {state:r.state,match:r.match,until:r.until,ok:true}
 }
 return {
   clear(){session=null;link=null},
   async handle(input){
     const op=input?.op
     if(op==='copyLink'){
       unlocked()
       if(!link||link.until<=Date.now())throw Error('ended')
       const {text,until}=link
       clipboard.writeText(text)
       setTimeout(()=>{if(clipboard.readText()===text)clipboard.clear()},until-Date.now()).unref()
       return {ok:true}
     }
     if(['attach','poll','withdraw'].includes(op))return guest(op)
     if(op==='reserve'){
       if((await net.status()).state!=='NeedsLogin')throw Error('offline')
       return await reserve(input,reviewPair)?guest('attach'):{cancel:true}
     }
     if(!['primaryStatus','setPrimary','unsetPrimary','issue','pending','cancel','approve','reject'].includes(op))throw Error('failed')
     if(['pending','primaryStatus','cancel'].includes(op))return primary(input)
     if(busy)return {error:errors.busy}
     busy=true
     try{return await primary(input)}finally{busy=false}
   },
   async send(partition,command){
     if(['rename','note','expire','delete'].includes(command.action)){
       const id=(await net.status()).self?.nodeId,key=masterKey(id)
       if(key)command={...command,proof:proof(key,site.server,{op:'manage',id,command})}
     }
     if(session&&command.action!=='logout'){
       const result=await request(session,command)
       if(!result.login)return result
       session=null
     }
     return request(partition,command)
   }
 }
}
module.exports={pairing,reserve,errors,forget}

const L=require('./i18n')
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
const errors=L.table(()=>({fleetAdmin:L('pairing.admin'),duplicate:L('pairing.duplicate'),policy:L('pairing.conflict'),unsupported:L('errors.unsupported'),primary:L('pairing.primaryChanged'),owner:L('pairing.identity'),match:L('pairing.mismatch'),controller:L('pairing.controller'),replay:L('pairing.processed'),code:L('pairing.invalidCode'),limit:L('pairing.limit'),ended:L('pairing.expiredCode'),
  incomplete:L('pairing.truncated'),
  dns:L('pairing.dns'),timeout:L('pairing.timeout'),unreachable:L('pairing.unreachable'),
  mismatch:L('pairing.siteMismatch'),proof:L('pairing.signature'),
  pairFormat:L('pairing.fullCode'),secure:L('pairing.secure'),site:L('pairing.site'),
  offline:L('pairing.connect'),locked:L('pairing.unlock'),busy:L('pairing.busy'),failed:L('pairing.serviceError')}))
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
   signal:AbortSignal.timeout(route==='primary'&&body.action!=='issue'?25000:10000),headers:{'Content-Type':'application/json','X-Islet-Client':'desktop'},body:JSON.stringify(body)}).catch(e=>{throw connectionError(e)})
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
 if(number!=='000000000'&&!await reviewPair(host))return
 progress(L('pairing.signatureCheck'))
 const config=await discovery.discover(host,site.fingerprint||pin).catch(e=>{throw connectionError(e)})
 if(!config.enrolled||site.server&&(site.server!==config.server||site.issuer!==config.issuer))throw Error('site')
 progress(L('pairing.codeCheck'))
 const key=generate()
 const result=await post(config.server,{action:'reserve',number,code,proof:proof(key,config.server,{op:'reserve',number,directory:'catalog-v1'})})
 if(!/^[0-9a-f]{48}$/.test(result.ticket)||!Number.isSafeInteger(result.until))throw Error('failed')
 const assigned=number==='000000000'?result.number:number
 if(!/^[1-9][0-9]{8}$/.test(assigned))throw Error('failed')
 save('pair-claim',{key,number:assigned,server:config.server,fingerprint:config.fingerprint,ticket:result.ticket,until:result.until,pairVersion:config.pairVersion})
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
   return r.login?{error:L('pairing.login'),login:true}:r
 }
 async function primary(input){
   const {op,ref}=input
   const [s]=await Promise.all([net.status(),op==='pending'?null:verifyLogin()])
   const id=s.self?.nodeId
   if(!id||s.state!=='Running'||s.self.online===false)throw Error('offline')
   if(op==='setPrimary'){
     unlocked()
     if(!await confirm(L('pairing.confirmPrimary'),L('pairing.confirmPrimaryHint')))return {cancel:true}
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
   if(!key)return {code:'primary',error:L('pairing.usePrimary')}
   if(['pending','primaryStatus'].includes(op)){
     if(locked||powerMonitor.getSystemIdleState(600)==='locked')throw Error('locked')
   }else unlocked()
   if(op==='unsetPrimary'&&!await confirm(L('pairing.unsetConfirm'),L('pairing.unsetHint')))return {cancel:true}
   const command={action:op,proof:proof(key,site.server,{scope:'pair-v1',op,id,ref,single:true,server:input.server===true,invite:op==='pending'?input.invite:undefined,followServer:op==='pending'&&input.followServer===true})}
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
     if(result.number!=='000000000'||!/^[2-9A-HJ-NP-Z]{12}$/.test(result.code))throw Error('unsupported')
     result.group=host+'/'+result.code.match(/.{4}/g).join('-')
     link={text:result.group,until:result.until}
     if(/^[a-f0-9]{64}$/.test(site.fingerprint))result.qr=require('./qr')('isletlink://pair/'+host+'/'+result.number+'/'+site.fingerprint+'#'+result.code)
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
     save('directory-reader',{key,fingerprint:site.fingerprint,server:site.server})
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
     if(op==='copyGroup'){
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
   async directory(id){
     const reader=load('directory-reader')
     const key=masterKey(id)||(reader?.server===site.server&&reader.fingerprint===site.fingerprint&&reader.key)
     if(key){
       try{
         return await post(site.server,{action:'directory',proof:proof(key,site.server,{op:'directory',scope:'catalog-v1',id})})
       }catch(e){
         if(!['owner','proof','failed'].includes(e.message))throw e
       }
     }
     return call({action:'directory',id})
   },
   async send(partition,command){
     if(command.action==='lost'){
       const result=await request(partition,command)
       if(result.ok||result.partial)session=partition
       return result
     }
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

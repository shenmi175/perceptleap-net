const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const day=86400000
function automatic({p,profile,check,download,install,cancel,available,notify,clock=Date.now}){
 const stamp=path.join(profile,'update-checked')
 let next=0,busy=false,pending,ready,lastAttempt='',active,paused=false
 try{next=Math.min(clock()+day,Number(fs.readFileSync(stamp,'utf8'))+day)||0}catch{}
 async function discard(){
   const item=ready
   ready=null
   if(item)await fs.promises.rm(path.dirname(item.file),{recursive:true,force:true}).catch(()=>{})
 }
 async function take(release){
   if(pending?.sha256===release.sha256)pending=null
   if(!ready||ready.sha256!==release.sha256)return
   const item=ready
   ready=null;pending=null
   try{
     const hash=crypto.createHash('sha256')
     for await(const data of fs.createReadStream(item.file))hash.update(data)
     if(hash.digest('hex')===release.sha256)return item.file
   }catch{}
   await fs.promises.rm(path.dirname(item.file),{recursive:true,force:true}).catch(()=>{})
   throw Error('Invalid cached file')
 }
 function configure(){
   if(!p.autoCheck||!p.autoDownload){active?.abort();discard()}
   if(!p.autoCheck){if(busy)cancel?.();pending=null;next=0;notify({message:'已关闭自动检查。'})}
   else if(!p.autoDownload&&pending)notify({message:'发现新版 v'+pending.latest,available:true})
 }
 async function tick(slow,cost,visible){
   paused=slow||cost!=='free'
   if(paused)active?.abort()
   if(!p.autoCheck||busy||slow||!available())return
   const now=clock()
   busy=true
   try{
     if(now>=next){
       next=now+3600000
       notify({message:'正在自动检查更新…',busy:true})
       const r=await check()
       if(!p.autoCheck)return
       if(!r||r.error){notify({message:r?.error||'暂时无法检查更新。'});return}
       if(ready&&ready.sha256!==r.sha256)await discard()
       pending=r.available?r:null
       next=now+day
       try{fs.writeFileSync(stamp,String(now),{mode:0o600})}catch{}
       notify({message:r.available?'发现新版 v'+r.latest:'已自动检查更新 · '+new Date(now).toLocaleString(),available:r.available})
     }
     if(!pending||!p.autoDownload||paused||!available())return
     if(!ready){
       const r=pending
       pending=null
       const controller=active=new AbortController()
       notify({message:'正在自动下载 v'+r.latest,busy:true})
       const file=await download(r,controller)
       ready={file,sha256:r.sha256}
       if(controller.signal.aborted||!p.autoDownload||!p.autoCheck){await discard();notify({message:'自动下载已停止。'});return}
       pending=r
       notify({message:'v'+r.latest+' 已下载并校验，等待安装。',available:true,ready:true})
     }
     const date=new Date(clock())
     // Never interrupt a locked or hidden desktop, or bypass the OS authorization step.
     if(p.scheduledInstall&&visible&&date.getHours()===Number(p.installHour)&&lastAttempt!==date.toDateString()&&available()){
       lastAttempt=date.toDateString()
       const r=pending
       pending=null
       const result=await install(r)
       if(!result?.ok)notify({message:result?.error||'已取消本次安装。',available:true})
     }
   }catch{notify({message:'自动更新未完成，可手动重试。'})}
   finally{active=null;busy=false}
 }
 return {tick,take,configure,pause(){paused=true;active?.abort()},close(){active?.abort();discard()}}
}
module.exports={automatic}

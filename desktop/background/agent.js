const L=require('../i18n')
// IPC v1 has a fixed local endpoint. Never forward arbitrary renderer commands.
const net=require('node:net')
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const updates=require('../updates')
const windows=process.platform==='win32'
const endpoint=windows?String.raw`\\.\pipe\IsletLink.Agent.v1`:'/run/isletlink-agent-'+process.getuid()+'/v1.sock'
const cache=windows?path.join(process.env.ProgramFiles,'PerceptLeap Engine','agent-state','update.bin'):
  '/var/lib/isletlink-agent-'+process.getuid()+'/update.bin'
function request(body,socket=endpoint){
 return new Promise((resolve,reject)=>{
   const c=net.createConnection(socket)
   let text='',ended=false
   function finish(error,result){
     if(ended)return
     ended=true;c.destroy()
     if(error)reject(error)
     else resolve(result)
   }
   c.setTimeout(['probe','benchmark'].includes(body.op)?21000:body.op==='wait'?16000:3500,()=>finish(Error('timeout')))
   c.once('error',finish)
   c.once('close',()=>finish(Error('closed')))
   c.once('connect',()=>c.write(JSON.stringify({...body,v:1})+'\n'))
   c.setEncoding('utf8')
   c.on('data',part=>{
     text+=part
     if(text.length>10*1024*1024)return finish(Error('size'))
     if(!text.endsWith('\n'))return
     try{
       const msg=JSON.parse(text)
       if(msg.v!==1||msg.error)throw Error('incompatible agent')
       finish(null,msg)
     }catch(e){finish(e)}
   })
 })
}
const keys=['smart','history','autoRecover','autoDNS','batterySaver','meteredSaver','autoCheck','autoDownload','targets','retention','interval']
function policy(p){
 const active={...p,autoDownload:!!p.autoCheck&&!!p.autoDownload}
 return Object.fromEntries(keys.map(key=>[key,active[key]]))
}
async function take(selected,source=cache){
 if(!fs.existsSync(source))return
 if(!Object.values(updates.files).includes(selected.file))throw Error('file')
 const root=await fs.promises.mkdtemp(path.join(require('node:os').tmpdir(),'perceptleap-update-'))
 const file=path.join(root,selected.file)
 try{
   const st=await fs.promises.lstat(source)
   if(!st.isFile()||st.size!==selected.size)throw Error('file')
   await fs.promises.copyFile(source,file,fs.constants.COPYFILE_EXCL)
   const hash=crypto.createHash('sha256')
   for await(const part of fs.createReadStream(file))hash.update(part)
   if(hash.digest('hex')!==selected.sha256)throw Error('digest')
   return file
 }catch(error){await fs.promises.rm(root,{recursive:true,force:true});throw error}
}
function client({p,file,version,notify,install,focused,call=request}){
 let prefs='',last='',ready='',attempt='',meta={},events=[],context={},stopped=false,pending,locked=false
 let migrationError=false,contextKey='',lastContext=0,error=false
 async function configure(){
   const next=policy(p),key=JSON.stringify(next)
   if(key===prefs)return
   let rows,invalid=false
   if(next.history&&fs.existsSync(file)){try{
     if(fs.statSync(file).size>1048576)throw Error('old history too large')
     rows=JSON.parse(fs.readFileSync(file,'utf8'))
     if(!Array.isArray(rows))throw Error('old history')
   }catch{invalid=true;rows=undefined}
   }
   let result
   try{result=await call({op:'configure',policy:next,rows})}
   catch(e){if(!rows)throw e; invalid=true;result=await call({op:'configure',policy:next})}
   if(!result.ok)throw Error('configuration')
   if(next.history&&!invalid)fs.rmSync(file,{force:true})
   migrationError=invalid
   prefs=key
 }
 function update(info){
   const id=JSON.stringify(info)
   if(!info||!p.autoCheck)return
   const release=info.manifest&&updates.verify(info.manifest,version,process.platform)
   if(last!==id){
     last=id
     ready=info.ready&&release?.available?release.sha256:''
     const code=info.code||(info.busy?'update.checking':!release?'update.failed':ready?'update.ready':release.available?'update.available':'update.checked')
     notify({code,version:release?.latest,message:info.message,busy:!!info.busy,available:!!release?.available,ready:!!ready},release)
   }
   const date=new Date()
   if(ready&&p.scheduledInstall&&p.autoDownload&&focused()&&date.getHours()===Number(p.installHour)&&attempt!==date.toDateString()){
     attempt=date.toDateString()
     install(release).catch(()=>{})
   }
 }
 async function sendContext(visible){
   if(!context.site||!context.owner||stopped)return
   const value={op:'context',...context,visible,locked}
   const key=JSON.stringify(value)
   if(key===contextKey&&Date.now()-lastContext<8000)return
   contextKey=key;lastContext=Date.now()
   try{await call(value)}catch{contextKey=''}
 }
 async function read(visible){
   if(pending)return pending
   pending=(async()=>{
     await configure()
     const r=await call({op:'snapshot'})
     if(!r.meta?.sampleAt||Math.abs(Date.now()-r.meta.sampleAt)>30000)throw Error('stale')
     error=false
     meta={...r.meta,pins:r.pins,migrationError};events=r.events||[]
     sendContext(visible)
     try{update(r.update)}catch{notify({message:L('updates.verification')})}
     // Login URLs and write authorization always come from the user engine session.
     if(['Running','Stopped'].includes(r.status?.BackendState)&&r.status.Self&&r.prefs?.ControlURL){
       const s=require('../engine').project(r.status,r.prefs)
       if(s.state!=='Foreign')return s
     }
   })().catch(()=>{error=true;prefs='';contextKey='';meta={};events=[]}).finally(()=>{pending=null})
   return pending
 }
 return {read,configure,check:(op,s)=>call({op,site:s.siteId,owner:s.self.nodeId}),async wait(){
   if(stopped||!Number.isSafeInteger(meta.sequence))return false
   const r=await call({op:'wait',after:meta.sequence})
   return r.revision!==meta.sequence
 },history:()=>events,context(c,visible){
   context={site:c.site,owner:c.owner,pins:c.pins?.slice(0,1024),compare:c.compare,minutes:c.minutes,historyNode:c.historyNode,detail:c.detail,overview:c.overview,manual:!!c.manual,dashboard:!!c.dashboard}
   sendContext(visible)
 },view(s){
   if(error)return {unavailable:true}
   return meta.owner===s.self?.nodeId&&meta.site===s.siteId?meta:{agent:meta.agent}
 },test:async ref=>{
   const r=await call({op:'probe',site:ref.siteId,owner:context.owner,node:ref.nodeId})
   return r.result
 },wake(){call({op:'wake'}).catch(()=>{})},
 lock(value){locked=value;sendContext(false)},
 cancel(){call({op:'cancel'}).catch(()=>{})},
 close(){sendContext(false);stopped=true},
 take:r=>r.sha256===ready?take(r):undefined,
 async clearHistory(s){
   if(pending)await pending
   const result=await call({op:'clearHistory',site:s.siteId,owner:s.self.nodeId})
   if(!result.ok)throw Error('clear')
   meta={};events=[];migrationError=false
   fs.rmSync(file,{force:true})
 },
 change(){last='';ready='';prefs='';return configure().then(()=>true).catch(()=>{error=true;return false})}}
}
module.exports={client,request,take,policy}

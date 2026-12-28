const L=require('../i18n')
// User-session tasks stay in Electron. No periodic probes, recovery or downloads here.
const {scheduler}=require('./scheduler')
function runtime({net,p,agent,readDevices,primary,renew,emit,visible}){
 const jobs=scheduler()
 let sync={},key='',revision=0,renewAt=0,locked=false,timer,stopped=false,reading,local=[]
 function invalidate(){sync={};jobs.reset();revision++;renewAt=0}
 function devices(force=false){
   return jobs.run('devices',agent.view(last).slow?120000:30000,async()=>{
     const result=await readDevices()
     return result?.login?{...result,retryLater:true}:result
   },result=>{
     revision++
     sync={at:Date.now(),state:result?.devices?'ok':result?.login?'login':'failed'}
   },force)
 }
 let last={},subscription=false,epoch=0,switching=false,verify=false
 function transition(active){
   switching=active
   epoch++
   clearTimeout(timer)
   if(!active&&!stopped){
     verify=true
     agent.wake()
     timer=setTimeout(tick,420)
   }
 }
 async function subscribe(){
   if(subscription||stopped||!visible()||!agent.wait)return
   subscription=true
   try{if(await agent.wait()&&!stopped&&visible())tick()}
   catch{}finally{subscription=false}
 }
 function accept(s){
   const next=JSON.stringify([s.siteId,s.account,s.self?.nodeId,s.state])
   if(key!==next){invalidate();key=next;local=[]}
   last=s
   if(!locked&&p.autoRefresh&&s.self?.nodeId&&['Running','Stopped'].includes(s.state)&&!s.stale){
     devices().then(r=>{
       if(!r?.devices||key!==next||locked||stopped)return
       if(!renewAt)renewAt=Date.now()+1500000
       if(Date.now()>=renewAt){renewAt=Date.now()+1500000;jobs.run('renew',60000,renew,()=>jobs.forget('devices'))}
     })
     if(s.state==='Running'&&s.self.online)jobs.run('primary',300000,primary)
   }
 }
 const view=s=>({...agent.view(s),revision,sync})
 async function tick(){
   if(stopped||reading||switching)return
   const started=epoch
   reading=true;clearTimeout(timer)
   try{
     let s=await agent.read(visible())
     if(stopped||started!==epoch)return
     // A service snapshot can predate the interactive session's last change.
     // Confirm a disagreement with the same engine used by the switch.
     if(verify||!s||(last.state&&s.state!==last.state))s=await net.status()
     if(!stopped&&started===epoch){verify=false;accept(s);emit(s,view(s))}
   }catch{if(!stopped&&started===epoch)emit({error:L('monitor.engineUnavailable')},view({}))}
   finally{
     reading=false
     if(!stopped&&!switching){
       clearTimeout(timer)
       const active=visible()&&agent.view(last).agent
       timer=setTimeout(tick,started!==epoch?420:visible()?(active?13000:4000):15000)
       if(active)subscribe()
     }
   }
 }
 return {transition,accept,view,session:(k,ms,fn,force=false)=>locked||stopped?Promise.resolve({error:L('monitor.locked')}):jobs.run(k,ms,fn,()=>{},force),
   invalidate,devices,master:()=>jobs.run('primary',60000,primary),
   test:agent.test,context:c=>agent.context(c,visible()),configure:()=>agent.change(),forget:k=>jobs.forget(k),
   clearHistory:async s=>{await agent.clearHistory(s);local=[];revision++},
   history:()=>[...local,...agent.history()].sort((a,b)=>b.at-a.at).slice(0,100),
   record:(code,severity="info")=>{local.unshift({code,severity,at:Date.now()});local=local.slice(0,32)},
   start(){timer=setTimeout(tick,250)},stop(){stopped=true;clearTimeout(timer);agent.close()},
   wake(){if(stopped)return;agent.wake();clearTimeout(timer);timer=setTimeout(tick,420)},
   lock(value){locked=value;agent.lock(value);invalidate()}}
}
module.exports={runtime}

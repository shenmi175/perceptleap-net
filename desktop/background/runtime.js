// User-session tasks stay in Electron. No periodic probes, recovery or downloads here.
const {scheduler}=require('./scheduler')
function runtime({net,p,agent,readDevices,primary,renew,emit,visible}){
 const jobs=scheduler()
 let key='',revision=0,renewAt=0,locked=false,timer,stopped=false,reading,local=[]
 function invalidate(){jobs.reset();revision++;renewAt=0}
 function devices(force=false){
   return jobs.run('devices',agent.view(last).slow?120000:30000,async()=>{
     const result=await readDevices()
     return result?.login?{...result,retryLater:true}:result
   },()=>revision++,force)
 }
 let last={},subscription=false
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
 const view=s=>({...agent.view(s),revision})
 async function tick(){
   if(stopped||reading)return
   reading=true;clearTimeout(timer)
   try{
     const s=await agent.read(visible())||await net.status()
     if(!stopped){accept(s);emit(s,view(s))}
   }catch{if(!stopped)emit({error:'无法读取网络引擎'},view({}))}
   finally{
     reading=false
     if(!stopped){
       const active=visible()&&agent.view(last).agent
       timer=setTimeout(tick,visible()?(active?13000:4000):15000)
       if(active)subscribe()
     }
   }
 }
 return {accept,view,session:(k,ms,fn,force=false)=>locked||stopped?Promise.resolve({error:'请解锁后重试'}):jobs.run(k,ms,fn,()=>{},force),
   invalidate,devices,master:()=>jobs.run('primary',60000,primary),
   test:agent.test,context:c=>agent.context(c,visible()),configure:()=>agent.change(),forget:k=>jobs.forget(k),
   history:()=>[...local,...agent.history()].sort((a,b)=>b.at-a.at).slice(0,100),
   record:event=>{local.unshift({event,at:Date.now()});local=local.slice(0,32)},
   start(){timer=setTimeout(tick,250)},stop(){stopped=true;clearTimeout(timer);agent.close()},
   wake(){if(stopped)return;agent.wake();clearTimeout(timer);timer=setTimeout(tick,420)},
   lock(value){locked=value;agent.lock(value);invalidate()}}
}
module.exports={runtime}

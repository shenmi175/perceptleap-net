const {scheduler}=require('./scheduler')
const {cost,interval}=require('./policy')
const {history}=require('./history')
const {trafficHistory}=require('../overview/traffic')
const identity=s=>JSON.stringify([s.siteId,s.self?.nodeId,s.account])
const live=s=>s.state==='Running'&&s.wantRunning!==false&&s.self?.online&&!s.stale
function runtime({net,p,file,readDevices,primary,renew,updates,emit,battery,clock=Date.now,measure=cost}){
 const jobs=scheduler(clock),traffic=trafficHistory(),log=history(file,p,clock)
 let scope='',snapshot,context={pins:[]},samples=new Map(),last=new Map(),version=0
 let suspended=false,locked=false,costState='unknown',slow=false,epoch=0,failed=false
 let probe,activeDNS,renewAt=0,lastMap='',connected=false
 function save(){
   try{log.flush(true);failed=false}catch{failed=true}
 }
 save()
 function invalidate(){
   epoch++;jobs.reset();version++;renewAt=0
   samples.clear();last.clear();activeDNS=null
 }
 function devices(force=false){
   return jobs.run('devices',slow?120000:30000,async()=>{
     const value=await readDevices()
     // Authentication failures must drop old account data and never leave it writable.
     if(value?.login)return {...value,retryLater:true}
     return value
   },()=>{version++},force)
 }
 function master(force=false){
   return jobs.run('primary',60000,primary,()=>{},force)
 }
 function record(s,n,result){
   if(!result||result.error||!live(snapshot)||scope!==identity(s))return
   const point={time:clock(),ms:result.ms,sent:result.sent,received:result.received,ip:n.ip,route:n.route}
   const points=samples.get(n.nodeId)||[]
   points.push(point)
   samples.set(n.nodeId,points.slice(-30))
   log.add(scope,n,point)
   last.set(n.nodeId,point.time)
 }
 async function test(ref,automatic=false){
   const s=snapshot
   const n=[...s?.peers||[],...s?.shared||[]].find(n=>n.nodeId===ref.nodeId)
   if(probe){
     if(probe.epoch===epoch&&probe.id===ref.nodeId&&probe.site===ref.siteId&&probe.ip===n?.ip)return probe.work
     if(automatic)return
     await probe.work.catch(()=>{})
     if(snapshot!==s||suspended||locked)return {error:"网络状态已变化，请重试"}
   }
   const generation=epoch
   const entry=probe={epoch,id:ref.nodeId,site:ref.siteId,ip:n?.ip}
   try{
     entry.work=net.probe(ref)
     const result=await entry.work
     if(generation===epoch&&n&&s.siteId===ref.siteId&&(!automatic||p.smart)&&
       [...snapshot.peers||[],...snapshot.shared||[]].some(v=>v.nodeId===n.nodeId&&v.ip===n.ip&&v.online))record(s,n,result)
     return result
   }finally{if(probe===entry)probe=null}
 }
 function monitor(s,peers,now){
   const online=peers.filter(n=>n.online&&n.ip)
   for(const [id,points] of samples){
     if(!online.some(n=>n.nodeId===id&&n.ip===points.at(-1).ip)||now-points.at(-1).time>300000)samples.delete(id)
   }
   for(const id of last.keys())if(!online.some(n=>n.nodeId===id))last.delete(id)
   if(!p.smart||probe||context.manual&&context.visible)return
   const due=online.filter(n=>{
     let delay=interval(p,context,n,slow)
     if(!Number.isFinite(delay))return false
     const points=samples.get(n.nodeId)||[]
     if(!slow&&points.at(-1)?.received===0&&points.at(-2)?.received!==0)delay=Math.min(delay,15000)
     return now-(last.get(n.nodeId)??-Infinity)>=delay
   })
   due.sort((a,b)=>(last.get(a.nodeId)||0)-(last.get(b.nodeId)||0))
   const n=due[0]
   if(!n)return
   last.set(n.nodeId,now)
   test({siteId:s.siteId,nodeId:n.nodeId},true).catch(()=>{})
 }
 function view(s){
   if(!s||identity(s)!==scope)return {}
   const target=[...s.peers||[],...s.shared||[]].find(n=>n.nodeId===context.overview)
   return {revision:version,slow,cost:costState,failed,dns:activeDNS,smart:p.smart,
     samples:live(s)?[...samples].map(([id,points])=>({id,points})):[],
     traffic:traffic.points.slice(),retention:p.history?p.retention:null,
     past:target&&p.history?{id:target.nodeId,...log.summary(scope,target)}:null}
 }
 function accept(s,visible=true,publish=true){
   if(!s||suspended)return
   const key=identity(s),now=clock()
   if(scope!==key){
     invalidate();context={pins:[]};scope=key;lastMap='';connected=false
   }
   if(snapshot?.state!==s.state||live(snapshot||{})!==live(s)){
     invalidate()
   }
   snapshot=s
   context.visible=visible&&!locked
   traffic.sample(live(s)?s:{},s.traffic,now)
   if(p.history)jobs.run('history',60000,save)
   jobs.run('cost',60000,measure,v=>{costState=v||'unknown'})
   slow=!!((p.batterySaver&&battery())||(p.meteredSaver&&costState!=='free'))
   if(!locked)updates?.(slow,costState,visible)
   const peers=[...s.peers||[],...s.shared||[]]
   const map=JSON.stringify(peers.map(n=>[n.nodeId,n.ip,n.online]))
   if(map!==lastMap){jobs.expire('devices');lastMap=map}
   if(!locked&&p.autoRefresh&&s.self?.nodeId&&['Running','Stopped'].includes(s.state)&&!s.stale){
     devices().then(r=>{
       if(!r?.devices||scope!==key||locked||suspended)return
       if(!renewAt)renewAt=now+25*60000
       if(now>=renewAt){
         renewAt=now+25*60000
         jobs.run('renew',60000,renew,()=>jobs.forget('devices'))
       }
     })
     if(live(s))jobs.run('primary',slow?600000:300000,primary)
   }
   if(live(s)&&!locked){
     monitor(s,peers,now)
     if(p.autoDNS&&s.dnsEnabled&&s.magicDNS&&s.self.dns&&(s.hasWarnings||!connected)){
       jobs.run('dns',300000,()=>net.checkDNS({siteId:s.siteId,nodeId:s.self.nodeId}),
         r=>{activeDNS=r?{code:r.code,time:clock()}:null})
     }
   }
   if(!s.dnsEnabled||!p.autoDNS||!live(s))activeDNS=null
   connected=live(s)
   if(visible&&publish&&!locked)emit(s,view(s))
 }
 return {accept,devices,master,test,view,invalidate,save,
   forget:key=>jobs.forget(key),
   context(c){
     if(!snapshot||c?.site!==snapshot.siteId||c?.owner!==snapshot.self?.nodeId||!Array.isArray(c.pins))return
     context={pins:c.pins.filter(id=>typeof id==='string').slice(0,1024),detail:c.detail,overview:c.overview,manual:!!c.manual}
   },
   configure(key){
     if(key==='history'||key==='retention'||!key)save()
     if(key==='autoDNS'){activeDNS=null;connected=false;jobs.forget('dns')}
     if(!key)connected=false
     if(!key||['smart','targets','interval','autoRefresh'].includes(key))invalidate()
   },
   pause(value){suspended=value;if(value){invalidate();save()}else connected=false},
   lock(value){locked=value;invalidate()},
   networkChanged(){jobs.forget('cost');costState='unknown'},
   wake(){jobs.reset();costState='unknown';connected=false}
 }
}
module.exports={runtime}

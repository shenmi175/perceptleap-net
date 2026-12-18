// Local samples only. Each counter belongs to one peer, not to a device name or IP.
function trafficHistory(){
 let scope,previous
 const points=[]
 function sample(snapshot,counters,time=Date.now()){
   const key=snapshot.state==='Running'&&snapshot.self?.nodeId?
     JSON.stringify([snapshot.siteId,snapshot.self.nodeId,snapshot.account]):null
   if(!key||scope!==key||time<previous?.time){
     points.length=0
     previous=null
     scope=key
   }
   if(!key)return
   const elapsed=previous?time-previous.time:Infinity
   if(elapsed<500)return
   const current=new Map(),rates=new Map()
   let down=0,up=0
   for(const {id,rx,tx} of counters||[]){
     if(!id||![rx,tx].every(v=>Number.isSafeInteger(v)&&v>=0))continue
     current.set(id,{rx,tx})
     const old=previous?.current.get(id)
     if(!old||elapsed>12000||rx<old.rx||tx<old.tx)continue
     const rate={down:(rx-old.rx)*1000/elapsed,up:(tx-old.tx)*1000/elapsed}
     down+=rate.down
     up+=rate.up
     rates.set(id,rate)
   }
   previous={time,current,rates}
   const valid=rates.size>0||(!counters?.length&&!snapshot.peers?.length&&!snapshot.shared?.length)
   points.push({time,down:valid?down:null,up:valid?up:null})
   while(points[0].time<time-300000)points.shift()
 }
 return {sample,points,rate:id=>previous?.rates.get(id)}
}
if(typeof module!=='undefined')module.exports={trafficHistory}

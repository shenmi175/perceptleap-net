// All recurring desktop jobs run off the recovery heartbeat. One in-flight job per key.
function scheduler(clock=Date.now){
 const jobs=new Map()
 let generation=0
 function reset(){generation++;jobs.clear()}
 function run(key,delay,fn,apply=()=>{},force=false){
   const old=jobs.get(key)
   if(old?.pending)return old.pending
   if(!force&&old&&clock()<old.time+(old.retry||delay))return Promise.resolve(old.value)
   const epoch=generation,job={time:clock(),value:old?.value}
   jobs.set(key,job)
   const current=()=>epoch===generation&&job===jobs.get(key)
   job.pending=Promise.resolve().then(fn).then(value=>{
     if(!current())return
     if(value?.retryLater)job.retry=Math.min(600000,2*(old?.retry||30000))
     else if(value?.temporary||value?.error)job.retry=Math.min(300000,2*(old?.retry||5000))
     job.value=value
     apply(value)
     return value
   }).catch(()=>{
     job.retry=Math.min(300000,2*(old?.retry||5000))
     if(current())apply(undefined)
   }).finally(()=>{job.pending=null;job.time=clock()})
   return job.pending
 }
 return {run,reset,expire:key=>{if(!jobs.get(key)?.pending)jobs.delete(key)},forget:key=>jobs.delete(key),peek:key=>jobs.get(key)?.value}
}
module.exports={scheduler}

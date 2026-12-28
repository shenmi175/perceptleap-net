const L=require('../i18n')
// A single, bounded read-only watch belongs to the current pairing dialog.
// Approval, rejection and withdrawal always require separate actions.
function pairWatch({read,emit,paused}){
 let active
 function stop(){clearTimeout(active?.timer);active=null}
 function start({id,op,invite,until,followServer=false}){
   if(!Number.isSafeInteger(id)||!['pending','poll'].includes(op))return false
   stop()
   const deadline=Math.min(Date.now()+600000,Number.isFinite(until)?until:Date.now()+300000)
   const job=active={id,failures:0}
   async function tick(){
     if(active!==job)return
     if(Date.now()>=deadline){stop();emit({id,expired:true});return}
     if(paused()){job.timer=setTimeout(tick,2500);return}
     let result
     try{result=await read({op,invite,followServer})}catch{}
     if(active!==job)return
     if(paused()){job.timer=setTimeout(tick,2500);return}
     result||={code:'unreachable',error:L('pairing.serviceUnavailable')}
     if(result.ok)job.failures=0
     const delay=Math.min(result.ok?2500:Math.min(10000,1000*2**Math.min(4,++job.failures)),Math.max(0,deadline-Date.now()))
     emit({id,result,delay})
     if(['approved','online','ended','failed','rejected'].includes(result.state))stop()
     else job.timer=setTimeout(tick,delay)
   }
   job.timer=setTimeout(tick,1000)
   return true
 }
 return {start,stop}
}
module.exports={pairWatch}

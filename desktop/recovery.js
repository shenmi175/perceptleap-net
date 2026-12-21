// The service owns connection intent. Never invoke up, login or down here.
// Wake/rebind only a still-running engine with a matching identity.
function recovery(net,{changed=()=>{},available=()=>true,clock=Date.now}={}){
 let timer,stopped=false,running=false,last='',lastRead=0,failures=0
 let missingSince=null,attempt=0,retryAt=0,epoch=0
 function reset(){missingSince=null;attempt=0;retryAt=0}
 function eligible(s){
   return s.state==='Running'&&s.wantRunning===true&&s.self?.nodeId&&s.self.online===false
 }
 async function observe(s){
   if(stopped)return
   lastRead=clock()
   failures=0
   const id=JSON.stringify([s.siteId,s.self?.nodeId])
   if(!eligible(s)){reset();return}
   if(missingSince===null||last!==id){reset();missingSince=clock();last=id}
   if(clock()-missingSince<8000||clock()<retryAt||!available())return
   retryAt=clock()+Math.min(300000,15000*2**attempt++)
   const current=epoch
   net.invalidate()
   const fresh=await net.status()
   if(current!==epoch||stopped||!eligible(fresh)||fresh.siteId!==s.siteId||fresh.self.nodeId!==s.self.nodeId||!available())return
   await net.rebind()
   net.invalidate()
 }
 function schedule(delay){
   clearTimeout(timer)
   if(!stopped)timer=setTimeout(tick,delay)
 }
 async function tick(){
   if(stopped)return
   if(running){schedule(1000);return}
   running=true
   const current=epoch
   try{
     if(!lastRead||clock()-lastRead>=5500){
       const s=await net.status()
       if(current!==epoch||stopped)return
       changed(s)
       await observe(s)
     }
   }catch{
     if(current===epoch&&!stopped){failures++;changed(null)}
   }finally{
     running=false
     if(current===epoch)schedule(failures?Math.min(30000,1000*2**(failures-1)):4000)
   }
 }
 function wake(){
   epoch++;net.invalidate();lastRead=0
   schedule(100)
 }
 return {observe,wake,start:()=>schedule(6000),stop(){stopped=true;epoch++;clearTimeout(timer)}}
}
module.exports={recovery}

// The service owns connection intent. Never invoke up, login or down here.
// Wake/rebind only a still-running engine with a matching identity.
function recovery(net,{changed=()=>{},available=()=>true,clock=Date.now,interfaces,networkChanged=()=>{},delay=()=>4000}={}){
 const events=[]
 let identity,lastState,lastPeers,links,started,remaining=0
 function record(event){
   const at=clock()
   events.unshift({event,at,elapsed:started==null?null:Math.max(0,at-started)})
   if(events.length>32)events.pop()
 }
 function transition(event){
   started=clock();remaining=5
   record(event)
 }
 function inspect(s,id){
   if(identity!==id){
     identity=id;events.length=0;started=null;lastState=lastPeers=undefined
   }
   if(interfaces){
     let next
     try{next=interfaces()}catch{return}
     if(links!==undefined&&links!==next){transition('网络接口变化');networkChanged()}
     links=next
   }
   const state=s.state==='Stopped'||s.wantRunning===false?'已停止连接':
     s.state!=='Running'?'等待引擎就绪':s.self?.online===false?'本机离线':s.stale?'等待控制端同步':'本机在线'
   if(lastState!==state||remaining===5){
     if(state==='本机离线'&&lastState==='本机在线')transition('连接中断')
     record(state);lastState=state
   }
   const peers=JSON.stringify([...(s.peers||[]),...(s.shared||[])].map(n=>[n.nodeId,n.online]).sort())
   if(lastPeers!==undefined&&peers!==lastPeers&&s.state==='Running')record('引擎设备状态已变化')
   lastPeers=peers
 }

 let timer,stopped=false,running=false,last='',lastRead=0,failures=0
 let missingSince=null,attempt=0,retryAt=0,epoch=0
 function reset(){missingSince=null;attempt=0;retryAt=0}
 function eligible(s){
   return s.state==='Running'&&s.wantRunning===true&&s.self?.nodeId&&s.self.online===false&&(!s.self.expiry||s.self.expiry>clock())
 }
 async function observe(s){
   if(stopped)return
   lastRead=clock()
   failures=0
   const id=JSON.stringify([s.siteId,s.self?.nodeId,s.account])
   inspect(s,id)
   if(remaining>0)remaining--
   if(!eligible(s)){reset();return}
   if(missingSince===null||last!==id){reset();missingSince=clock();last=id}
   if(clock()-missingSince<8000||clock()<retryAt||!available())return
   retryAt=clock()+Math.min(300000,15000*2**attempt++)
   const current=epoch
   net.invalidate()
   const fresh=await net.status()
   if(current!==epoch||stopped||!eligible(fresh)||fresh.siteId!==s.siteId||fresh.account!==s.account||fresh.self.nodeId!==s.self.nodeId||!available())return
   record('尝试重新绑定网络接口')
   try{await net.rebind()}catch{record('重新绑定失败，稍后重试');return}
   record('已请求重新绑定')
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
     if(remaining||!lastRead||clock()-lastRead>=delay()-200){
       const s=await net.status()
       if(current!==epoch||stopped)return
       await observe(s)
       changed(s)
     }
   }catch{
     if(current===epoch&&!stopped){failures++;if(failures===1)record('暂时无法读取引擎');changed(null)}
   }finally{
     running=false
     if(current===epoch)schedule(failures?Math.min(30000,1000*2**(failures-1)):remaining?1200:delay())
   }
 }
 function wake(reason){
   if(stopped)return
   if(reason)transition(reason)
   epoch++;net.invalidate();lastRead=0
   schedule(100)
 }
 return {observe,wake,record,history:()=>events.slice(),start:()=>schedule(6000),stop(){stopped=true;epoch++;clearTimeout(timer)}}
}
module.exports={recovery}

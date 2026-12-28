const L=require('../i18n')
// Only a live network-map identity may select the destination. Never return raw CLI output.
const {resolveDevice}=require('../network')
function latency(output){
 const match=/^pong from .*? in (<?)([\d.]+)(ns|µs|us|ms|s)\s*$/m.exec(output)
 if(!match)return null
 const ms=Number(match[2])*({ns:1e-6,'µs':.001,us:.001,ms:1,s:1000})[match[3]]
 return Number.isFinite(ms)?ms:null
}
function connectionTest(status,cli){
 let busy=false
 return async ref=>{
   if(busy)return {error:L('overview.wait')}
   busy=true
   try{
     const target=async()=>{
       const s=await status()
       const n=resolveDevice(s,ref)
       if(s.stale||!n?.online||!n.ip||s.self?.online===false||n===s.self)throw Error('Unavailable')
       return n.ip
     }
     const ip=await target(),times=[]
     for(let i=0;i<3;i++){
       if(i&&ip!==await target())throw Error('Changed')
       let output
       try{output=await cli('ping','--c=1','--timeout=2s',ip)}
       catch(e){
         if(!/timed out|timeout|no reply/i.test(String(e.stdout)+' '+e.stderr))throw e
         continue
       }
       const ms=latency(output)
       if(ms!==null)times.push(ms)
       else if(!/timed out|timeout|no reply/i.test(output))throw Error('Unknown reply')
     }
     if(ip!==await target())throw Error('Changed')
     return {ms:times.length?times.reduce((a,b)=>a+b)/times.length:null,received:times.length,sent:3}
   }catch{return {error:L('overview.failed')}}
   finally{busy=false}
 }
}
module.exports={connectionTest,latency}

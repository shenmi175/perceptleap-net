// Executed in the disposable owner's network namespace, with a local-only
// mock for the system browser and a CA mounted only for the trusted run.
const assert=require('node:assert/strict')
const {directory,probeTLS}=require('../desktop/fleet/directory')
const {project}=require('../desktop/network')
const {server}=require('../desktop/site')
const state=project(JSON.parse(require('node:fs').readFileSync(0,'utf8')),{
 ControlURL:server,WantRunning:true,CorpDNS:true
})
const nas=state.shared.find(n=>n.name==='nas')
const api=process.env.LAB_API,revoked=process.env.TRUSTED==='revoked'
if(!revoked)assert.ok(nas?.online)
const expected=process.env.LAB_DOMAIN
async function query(id){
 if(api){
   const result=await fetch(api+'/_islet/devices/v1',{method:'POST',redirect:'error',signal:AbortSignal.timeout(7000),
    headers:{'x-islet-client':'desktop','content-type':'application/json'},body:JSON.stringify({action:'directory',id})})
   assert.equal(result.status,200)
   return result.json()
 }
 return {items:[{id:'fc61f467-2e9a-471c-bce8-277def109002',to:nas.nodeId,label:'Photos',proto:'https',port:443,
    path:'/objects/lab',addresses:nas.addresses,alias:expected===nas.dns?'':expected.split('.')[0]}]}
}
const opened=[]
const run=directory({net:{status:async()=>state},query,launch:url=>opened.push(url)})
;(async()=>{
 const list=await run({op:'list'})
 if(revoked){
   assert.deepEqual(list,{ok:true,items:[],missing:0})
   console.log('Managed desktop directory: empty after port revocation OK')
   return
 }
 assert.equal(list.items?.length,1,JSON.stringify(list))
 const {id,address}=list.items[0]
 assert.equal(address,'https://'+expected+'/objects/lab')
 if(['outage','withdraw'].includes(process.env.TRUSTED)){
   const withdrawing=process.env.TRUSTED==='withdraw'
   assert.ok(api&&nas.ip==='100.64.0.3')
   if(withdrawing)require('node:fs').accessSync('/signals',require('node:fs').constants.W_OK)
   const steps=[]
   const real=directory({
     net:{status:async()=>state},
     query:node=>{steps.push('authorize');return query(node)},
     launch:url=>steps.push('open '+url),
     tlsCheck:async(item,local,timeout)=>{
       steps.push(item.ip===nas.ip?'IPv4':'IPv6')
       const attempt=probeTLS(item,local,timeout)
       if(withdrawing&&item.ip===nas.ip){
         try{require('node:fs').writeFileSync('/signals/revoke','')}
         catch(e){await attempt.catch(()=>{});throw e}
       }
       return attempt
     }
   })
   const before=performance.now()
   const verdict=await real({op:'open',id,address})
   const elapsed=Math.round(performance.now()-before)
   if(withdrawing){
     assert.match(verdict.error,/授权已变化/)
     assert.deepEqual(steps,['authorize','IPv4','authorize'])
     console.log('Grant removed during IPv4 failure: no second handshake and no browser launch OK')
   }else{
     assert.deepEqual(verdict,{ok:true})
     assert.deepEqual(steps,['authorize','IPv4','authorize','IPv6','authorize','open '+address])
     assert.ok(elapsed>=3900)
     console.log('Real IPv4 timeout and trusted IPv6 fallback OK in',elapsed,'ms')
   }
   return
 }
 const result=await run({op:'open',id,address})
 if(process.env.TRUSTED==='yes'){
   assert.deepEqual(result,{ok:true})
   assert.deepEqual(opened,[address])
   const checked=await run({op:'check',id,address})
   assert.ok(checked.expires>Date.now())
   if(api&&expected!==nas.dns){
     const legs=[]
     const alternate=directory({
       net:{status:async()=>state},query,
       launch:()=>assert.fail('checking a service never launches an app'),
       tlsCheck:async(item,local,timeout)=>{
         legs.push([item.ip,local])
         if(item.ip===nas.ip)throw Error('transport')
         return probeTLS(item,local,timeout)
       }
     })
     const response=await alternate({op:'check',id,address})
     assert.equal(response.code,'trusted',JSON.stringify(response))
     assert.deepEqual(legs.map(([remote,local])=>[remote.includes(':'),local.includes(':')]),[[false,false],[true,true]])
     console.log('Simulated IPv4 transport interruption, real authorized IPv6 TLS OK')
   }
   console.log('Desktop HTTPS: engine state + DNS + system CA + TLS + fresh permissions OK')
 }else{
   assert.match(result.error,/证书校验失败/)
   assert.deepEqual(opened,[])
   console.log('Desktop HTTPS: unknown issuer refused OK')
 }
})().catch(err=>{console.error(err);process.exitCode=1})

// Run inside node A of tests/network-lab.sh only.
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {serviceCheck}=require('./desktop/devices/service')
const {connectionTest}=require('./desktop/overview/probe')
function cli(...args){return execFileSync('/engine/tailscale',args,{encoding:'utf8'})}
function status(){
 const s=JSON.parse(cli('status','--json'))
 const node=n=>({nodeId:n.ID,addresses:n.TailscaleIPs,online:n.Online,ip:n.TailscaleIPs[index]})
 return {self:node(s.Self),siteId:'lab',state:s.BackendState,peers:Object.values(s.Peer).map(node)}
}
let index=0
;(async()=>{
 const {project,diagnose,compareDNS}=require('./desktop/network')
 const {server}=require('./desktop/site')
 const snapshot=project(JSON.parse(cli('status','--json')),{ControlURL:server,CorpDNS:true})
 for(const n of [snapshot.self,snapshot.peers[0]]){
   const ref={siteId:snapshot.siteId,nodeId:n.nodeId}
   const result=await compareDNS(snapshot,ref,await diagnose(snapshot,ref))
   console.log(n===snapshot.self?'self':'peer',result.code,result.checks)
   assert.equal(result.checks.find(r=>r.family===4).engine,'ok')
 }
 const check=serviceCheck(status)
 for(index=0;index<2;index++){
   const ref={siteId:'lab',nodeId:status().peers[0].nodeId,port:24681}
   const result=await connectionTest(status,cli)(ref)
   assert.equal(result.received,3,JSON.stringify(result))
   const start=Date.now()
   assert.equal((await check(ref)).code,'connected')
   console.log('TCP connected in',Date.now()-start,'ms')
   assert.equal((await check(ref)).code,'refused')
   console.log('IPv'+(index?6:4)+' private probe 3/3, TCP handshake and refusal OK')
 }
})()

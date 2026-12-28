const test=require('node:test')
const assert=require('node:assert/strict')
const {project,directory}=require('../desktop/fleet/directory')
const uuid='303a141b-68c2-49b4-a506-4fb03eca5d19'
const ip='100.64.0.5',v6='fd7a:115c:a1e0::5'
const node={name:'nas',nodeId:'5',ip,online:true,addresses:[ip,v6],dns:'nas.mesh.test'}
const self={nodeId:'3',ip:'100.64.0.3',online:true,addresses:['100.64.0.3','fd7a:115c:a1e0::3']}
const s={siteId:'site',state:'Running',self,shared:[node],peers:[],suffix:'mesh.test',magicDNS:true,dnsEnabled:true}
const entry={id:uuid,to:'5',label:'Photos',proto:'https',port:8443,path:'/photos/',addresses:node.addresses}
const address='https://nas.mesh.test:8443/photos/'
const open={id:uuid,op:'open',address}
function fixture(overrides={}){
 const launched=[],clipboard=[],calls=[]
 const run=directory({
   net:{status:async()=>s,service:async cmd=>{calls.push(cmd);return {ok:true,code:'connected'}}},
   query:async id=>{calls.push(id);return {items:[entry]}},
   resolve:async name=>{calls.push(name);return [{address:ip},{address:v6}]},
   tlsCheck:async(i,a)=>{calls.push([i.ip,i.host,a]);return {ok:true,code:'trusted'}},
   launch:url=>launched.push(url),copy:text=>clipboard.push(text),...overrides
 })
 return {run,launched,clipboard,calls}
}
test('only a currently bound private device can be projected into the directory',()=>{
 assert.equal(project(s,entry).address,address)
 assert.equal(project(s,{...entry,alias:'gallery',port:443}).address,'https://gallery.mesh.test/photos/')
 assert.equal(project({...s,shared:[{...node,ip:v6,addresses:[v6]}]},{...entry,proto:'tcp',path:''}).address,'['+v6+']:8443')
 for(const bad of [{path:'//link.test'},{path:'/../admin'},{path:'/app?token'},{path:'/foo%2f..'},{path:'/a\\b'},
    {path:'/x#link'},{alias:'a.different.test'},{alias:'@outside'},{proto:'file'},{port:0},{port:65536},{port:'443'},
    {to:'3'},{to:'7'},{label:'\u202eabcdef'},{label:'a'.repeat(41)},{id:false},{addresses:['100.64.0.8']},
    {addresses:[ip,v6,'10.0.0.2']},{addresses:[ip,'::ffff:100.64.0.5']}]){
   assert.equal(project(s,{...entry,...bad}),undefined)
 }
 for(const bad of [{state:'Stopped'},{self:{...self,addresses:undefined}},{self:{...self,online:false}},{stale:true},
    {peers:[node]},{shared:[]},{suffix:'wrong.test'},{shared:[{...node,dns:'external.test'}]}]){
   assert.equal(project({...s,...bad},entry),undefined)
 }
})
test('opening an HTTPS service checks the selected URL, local IP, DNS, trust and a second authorization',async()=>{
 const {run,calls,launched}=fixture()
 assert.equal((await run(open)).ok,true)
 assert.deepEqual(calls,['3','nas.mesh.test.',[ip,'nas.mesh.test','100.64.0.3'],'3'])
 assert.deepEqual(launched,[address])
 assert.ok((await run({...open,address:'https://different.test'})).error)
 assert.equal(launched.length,1)
})
test('blocked, stale, ambiguous, mixed-DNS or untrusted services never launch',async()=>{
 let reads=0,lock=false
 for(const overrides of [
   {resolve:async()=>[{address:ip},{address:'127.0.0.1'}]},
   {resolve:async()=>[{address:'100.64.0.9'}]},
   {resolve:async()=>[]},
   {net:{status:async()=>({...s,dnsEnabled:false})}},
   {net:{status:async()=>({...s,magicDNS:false})}},
   {query:async()=>({items:[entry,entry]})},
   {tlsCheck:async()=>({ok:false,code:'trusted'})},
   {tlsCheck:async()=>{throw Error('tls')}},
   {query:async()=>({items:++reads===1?[entry]:[]})},
   {enabled:()=>!lock,tlsCheck:async()=>{lock=true;return {ok:true,code:'trusted'}}}
 ]){
   const {run,launched}=fixture(overrides)
   assert.ok((await run(open)).error)
   assert.deepEqual(launched,[])
 }
 assert.equal(reads,2)
})
test('copy is permitted for private listeners, UDP cannot be probed and HTTP never auto-opens',async()=>{
 for(const proto of ['tcp','udp','http']){
  const item={...entry,proto,path:''}
  const {run,clipboard,launched}=fixture({query:async()=>({items:[item]})})
  const [{address}]=(await run({op:'list'})).items
  const cmd={...open,address}
  assert.ok((await run(cmd)).error)
  const checked=await run({...cmd,op:'check'})
  if(proto==='udp')assert.ok(checked.error)
  else assert.equal(checked.code,'connected')
  assert.equal((await run({...cmd,op:'copy'})).ok,true)
  assert.deepEqual(clipboard,[address])
  assert.deepEqual(launched,[])
 }
})
test('HTTPS selects a resolved family, retries only transport once and launches at most once',async()=>{
 const ok={ok:true,code:'trusted',expires:Date.now()+5000}
 const {run,launched,calls}=fixture({
   tlsCheck:async(i,a,t)=>{
     calls.push([i.ip,a,t])
     if(i.ip===ip)throw Error('transport')
     return ok
   }
 })
 assert.equal((await run(open)).ok,true)
 assert.deepEqual(calls,['3','nas.mesh.test.',[ip,self.ip,4000],'3','nas.mesh.test.',[v6,self.addresses[1],4000],'3'])
 assert.deepEqual(launched,[address])
 const only6=fixture({resolve:async()=>[{address:v6}]})
 assert.equal((await only6.run(open)).ok,true)
 assert.deepEqual(only6.calls,['3',[v6,'nas.mesh.test',self.addresses[1]],'3'])
})
test('alternate family never hides a trust error, revoked permission, DNS change or loss of ownership',async()=>{
 for(const scenario of ['tls','unknown','revoked','dns','family','identity','again','single']){
   let count=0
   const {run,launched}=fixture({
     query:async()=>({items:scenario==='revoked'&&count?[]:[entry]}),
     net:{status:async()=>scenario==='identity'&&count?{...s,siteId:'other'}:s},
     resolve:async()=>{
       if(scenario==='dns'&&count)return [{address:ip},{address:'100.64.0.11'}]
       if(scenario==='single'||scenario==='family'&&count)return [{address:ip}]
       return [{address:v6},{address:ip}]
     },
     tlsCheck:async()=>{count++;throw Error(['tls','unknown'].includes(scenario)?scenario:'transport')}
   })
   assert.ok((await run(open)).error,scenario)
   assert.equal(count,scenario==='again'?2:1,scenario)
   assert.deepEqual(launched,[])
 }
})

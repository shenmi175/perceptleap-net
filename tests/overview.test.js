const test=require('node:test')
const assert=require('node:assert/strict')
const {trafficHistory}=require('../desktop/overview/traffic')
const {connectionTest,latency}=require('../desktop/overview/probe')
const snapshot={state:'Running',siteId:'a',self:{nodeId:'1',online:true},peers:[{nodeId:'2',online:true,ip:'100.64.0.2'}]}
test('traffic deltas isolate peers, counter resets, long gaps and site changes',()=>{
 const h=trafficHistory()
 const tick=(time,rx,id='2',s=snapshot)=>h.sample(s,[{id,rx,tx:rx/2}],time)
 tick(1000,100)
 assert.equal(h.points[0].down,null)
 tick(5000,500)
 assert.deepEqual(h.rate('2'),{down:100,up:50})
 tick(9000,20)
 assert.equal(h.points.at(-1).down,null)
 tick(13000,1024,'3')
 assert(!h.rate('3'))
 tick(33000,2048,'3')
 assert(!h.rate('3'))
 tick(37000,4096,'3',{...snapshot,siteId:'b'})
 assert.equal(h.points.length,1)
 assert(!h.rate('3'))
 h.sample({state:'Stopped'},[],41000)
 assert.equal(h.points.length,0)
})
test('probe only resolves authorized live peers, counts timeouts and hides CLI output',async()=>{
 const calls=[]
 const probe=connectionTest(async()=>snapshot,async(...args)=>{
   calls.push(args)
   if(calls.length===2)throw {stdout:'ping timed out'}
   return 'pong from pc (100.64.0.2) via DERP(test) in 12.5ms\n'
 })
 for(const ref of [{nodeId:'2',siteId:'b'},{nodeId:'3',siteId:'a'},{nodeId:'1',siteId:'a'}])assert((await probe(ref)).error)
 assert.equal(calls.length,0)
 assert.deepEqual(await probe({siteId:'a',nodeId:'2',ip:'other'}),{ms:12.5,received:2,sent:3})
 assert.equal(calls.length,3)
 assert(calls.every(a=>a.at(-1)==='100.64.0.2'))
 assert.equal(latency('pong from pc in 200µs'),.2)
 assert.equal(latency('unknown'),null)
})

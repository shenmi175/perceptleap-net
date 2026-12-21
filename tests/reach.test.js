const test=require('node:test')
const assert=require('node:assert/strict')
const {serviceCheck,handshake}=require('../desktop/devices/service')
const {watchSession}=require('../desktop/engine')
const {EventEmitter,once}=require('node:events')
const delay=require('node:timers/promises').setTimeout
const ref={siteId:'a',nodeId:'other',port:443}
function state(ip='100.64.0.2'){
 return {siteId:'a',state:'Running',self:{nodeId:'self',online:true,addresses:['100.64.0.1','fd7a:115c:a1e0::1']},
  peers:[{nodeId:'other',online:true,ip,addresses:[ip]}]}
}
test('single explicit service check binds to live tunnel identity, IPv4 and IPv6',async()=>{
 for(const ip of ['100.64.0.2','fd7a:115c:a1e0::2']){
   let options
   const check=serviceCheck(async()=>state(ip),async o=>{options=o;return 'connected'})
   assert.equal((await check({...ref,host:'example.org',ip:'127.0.0.1'})).code,'connected')
   assert.deepEqual(options,{host:ip,localAddress:ip.slice(0,-1)+'1',family:ip.includes(':')?6:4,port:443})
 }
})
test('invalid inputs, stale snapshots, local and non-overlay addresses cannot dial',async()=>{
 let calls=0,s=state()
 const check=serviceCheck(async()=>s,async()=>calls++)
 for(const port of [0,'443',-1,1.5,65536,null,undefined])assert.equal((await check({...ref,port})).code,'invalid')
 for(const r of [{siteId:'b'},{nodeId:'self'},{nodeId:'missing'}])assert.equal((await check({...ref,...r})).code,'unavailable')
 for(s of [state('127.0.0.1'),state('::1'),state('100.64.0.1'),{...state(),stale:true},{...state(),state:'Stopped'}])
   assert.equal((await check(ref)).code,'unavailable')
 s=state();s.peers[0].online=false
 await check(ref)
 assert.equal(calls,0)
})
test('concurrent checks blocked and changed identity discards success',async()=>{
 const s=state()
 const check=serviceCheck(async()=>s,async()=>{s.self.nodeId='new';return 'connected'})
 const pending=check(ref)
 assert.equal((await check(ref)).code,'busy')
 assert.equal((await pending).code,'changed')
})
test('TCP handshake distinguishes real loopback listener and refusal',async()=>{
 const srv=require('node:net').createServer(socket=>socket.end())
 srv.listen(0,'127.0.0.1')
 await once(srv,'listening')
 const opts={host:'127.0.0.1',port:srv.address().port,localAddress:'127.0.0.1'}
 try{assert.equal(await handshake(opts),'connected')}finally{await new Promise(resolve=>srv.close(resolve))}
 assert.equal(await handshake(opts),'refused')
})
test('watcher coalesces events and does not forward private data or run after stop',async()=>{
 const child=new EventEmitter()
 child.stdout=new EventEmitter()
 child.kill=()=>child.emit('close')
 const events=[]
 const stop=watchSession('mock',()=>child,10,(...args)=>events.push(args))
 child.stdout.emit('data','private');child.stdout.emit('data','another')
 await delay(480)
 assert.deepEqual(events,[[]])
 child.stdout.emit('data','last')
 stop()
 await delay(450)
 assert.equal(events.length,1)
})

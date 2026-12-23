const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto')
const {scheduler}=require('../desktop/background/scheduler')
const {request,client,take,policy}=require('../desktop/background/agent')
const {defaults,valid}=require('../desktop/background/policy')
const {runtime}=require('../desktop/background/runtime')
const temp=t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'islet-background-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 return root
}
test('deduplicate, back off and ignore stale results even on forced refresh',async()=>{
 let now=1,calls=0,count=0
 const q=scheduler(()=>now)
 const fn=async()=>{calls++;return {temporary:true}}
 const a=q.run('read',1,fn,()=>count++)
 assert.equal(a,q.run('read',1,fn,()=>count++,true))
 await a
 now+=500
 await q.run('read',1,fn)
 assert.equal(calls,1)
 now+=11000
 const b=q.run('read',1,fn,()=>count++)
 q.reset()
 assert.equal(await b,undefined)
 assert.equal(count,1)
 assert.equal(q.peek('read'),undefined)
})
test('policy excludes credentials and rejects invalid settings',()=>{
 assert.equal(policy({...defaults,password:'secret'}).password,undefined)
 assert.equal(valid('interval','0'),false)
 assert.equal(valid('autoCheck','yes'),false)
 assert.equal(policy(defaults).autoCheck,false)
})
test('migrate the bounded prior file only after a positive response',async t=>{
 const file=path.join(temp(t),'old')
 fs.writeFileSync(file,'[]')
 let ack=false
 const bridge=client({p:{...defaults,history:true},file,call:async b=>{assert.equal(b.op,'configure');return {ok:ack}}})
 await assert.rejects(bridge.configure())
 assert(fs.existsSync(file))
 ack=true;await bridge.configure()
 assert(!fs.existsSync(file))
})
test('cached package requires exact signed size and hash',async t=>{
 const file=path.join(temp(t),'cache')
 const r={sha256:crypto.createHash('sha256').update('abc').digest('hex'),size:3,file:'perceptleap-net_amd64.deb'}
 fs.writeFileSync(file,'xyz')
 await assert.rejects(take(r,file))
 fs.writeFileSync(file,'abc')
 const copy=await take(r,file)
 t.after(()=>fs.rmSync(path.dirname(copy),{recursive:true,force:true}))
 assert.equal(fs.readFileSync(copy,'utf8'),'abc')
})
test('agent socket unavailable never enables alternate probing',async t=>{
 const bridge=client({p:defaults,file:path.join(temp(t),'old'),call:async()=>{throw Error('offline')}})
 assert.equal(await bridge.read(true),undefined)
 assert(bridge.view({}).unavailable)
 await assert.rejects(bridge.test({nodeId:'a'}))
})
test('shared account inventory requests never re-run engine probes',async()=>{
 let calls=0
 const r=runtime({agent:{view:()=>({}),history:()=>[],close(){}},net:{},p:{autoRefresh:true},readDevices:async()=>{calls++;return {devices:[]}},primary:async()=>({})})
 r.accept({state:'Running',siteId:'test',self:{nodeId:'one',online:true}})
 await Promise.all([r.devices(),r.devices()])
 assert.equal(calls,1)
 r.stop()
})
test('v1 client rejects incompatible servers',async t=>{
 const socket=path.join(temp(t),'sock')
 const server=require('node:net').createServer(c=>{c.once('data',()=>c.end('{"v":2}\n'))})
 await new Promise(resolve=>server.listen(socket,resolve))
 t.after(()=>server.close())
 await assert.rejects(request({op:'health'},socket))
})
test('a damaged legacy history file cannot disable monitoring or be silently discarded',async t=>{
 const file=path.join(temp(t),'old')
 const state={siteId:'site',self:{nodeId:'local'}}
 for(const raw of ['[','[[]]']){
   fs.writeFileSync(file,raw)
   const bridge=client({p:{...defaults,history:true},file,call:async b=>{
     if(b.rows)throw Error('migration')
     if(b.op==='configure')return {ok:true}
     return {meta:{sampleAt:Date.now(),agent:'test',owner:'local',site:'site'},pins:['peer']}
   }})
   await bridge.read(false)
   assert.equal(bridge.view(state).migrationError,true)
   assert.deepEqual(bridge.view(state).pins,['peer'])
   assert.equal(bridge.view({...state,siteId:'other'}).pins,undefined)
   assert.equal(fs.readFileSync(file,'utf8'),raw)
 }
})
test('disabled parent keeps child preferences but blocks automatic downloads',()=>{
 const p={...defaults,autoDownload:true,scheduledInstall:true}
 assert.equal(policy(p).autoDownload,false)
 assert.equal(p.autoDownload,true)
 p.autoCheck=true
 assert.equal(policy(p).autoDownload,true)
})
test('pausing history does not delete unmigrated data',async t=>{
 const file=path.join(temp(t),'network-history.json')
 fs.writeFileSync(file,'[]')
 const agent=client({p:defaults,file,call:async()=>({ok:true})})
 await agent.configure()
 assert.equal(fs.readFileSync(file,'utf8'),'[]')
})

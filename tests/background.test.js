const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto')
const {scheduler}=require('../desktop/background/scheduler')
const {history}=require('../desktop/background/history')
const {runtime}=require('../desktop/background/runtime')
const {automatic}=require('../desktop/background/updates')
const {defaults,cost,interval,valid}=require('../desktop/background/policy')
const settle=()=>new Promise(resolve=>setImmediate(resolve))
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
test('traffic limits and user choices',async()=>{
 const n={nodeId:'pc',online:true,ip:'100.64.0.2'}
 const c={pins:['pc'],visible:false,detail:'pc'}
 const p={...defaults,smart:true}
 assert.equal(interval(defaults,c,n,false),Infinity)
 assert.equal(interval(p,c,n,false),60000)
 c.visible=true
 assert.equal(interval(p,c,n,false),10000)
 assert.equal(interval(p,c,n,true),300000)
 c.pins=[]
 assert.equal(interval(p,c,n,false),Infinity)
 assert.equal(interval({...p,targets:'all'},c,{...n,online:false},false),Infinity)
 assert.equal(valid('interval','0'),false)
 assert.equal(valid('autoCheck','true'),false)
 assert.equal(await cost('linux',async()=>({stdout:'GENERAL.STATE:100 (connected)\nGENERAL.METERED:yes (guessed)'})),'metered')
 assert.equal(await cost('linux',async()=>{throw Error()}),'unknown')
})
test('history is scoped, bounded, expires and is erased on opt-out',t=>{
 const file=path.join(temp(t),'log'),p={...defaults,history:true,retention:'6'}
 let now=Date.now()
 const n={nodeId:'private-id',ip:'100.64.0.2',path:'relay'}
 const h=history(file,p,()=>now)
 for(let i=0;i<4500;i++)h.add('personal',n,{time:now,ms:8,received:2,sent:3})
 h.flush(true)
 assert.ok(fs.statSync(file).size<1024*1024)
 assert.doesNotMatch(fs.readFileSync(file,'utf8'),/personal|private-id|100\.64/)
 assert.equal(h.read('personal',n).length,4096)
 assert.deepEqual(h.read('other',n),[])
 assert.deepEqual(h.read('personal',{...n,ip:'other'}),[])
 const next=history(file,p,()=>now)
 assert.equal(next.read('personal',n).length,4096)
 now+=21600000
 assert.deepEqual(next.read('personal',n),[])
 p.history=false;next.flush(true)
 assert.equal(fs.existsSync(file),false)
})
function fixture(t){
 const p={...defaults,autoRefresh:true}
 const calls={probes:[],devices:0,primary:0,dns:0,renew:0}
 let now=Date.now()
 const s={siteId:'site',account:'me',state:'Running',wantRunning:true,magicDNS:true,dnsEnabled:true,
   self:{nodeId:'self',ip:'100.64.0.1',dns:'self.test',online:true},
   peers:[{nodeId:'a',ip:'100.64.0.2',online:true},{nodeId:'b',ip:'100.64.0.3',online:true}]}
 const net={probe:async ref=>{calls.probes.push(ref.nodeId);return {ms:5,received:3,sent:3}},
   checkDNS:async()=>{calls.dns++;return {code:'ok'}}}
 const r=runtime({net,p,file:path.join(temp(t),'history'),readDevices:async()=>{calls.devices++;return {devices:[]}},
   primary:async()=>{calls.primary++;return {ok:true}},renew:async()=>calls.renew++,battery:()=>false,
   clock:()=>now,measure:async()=>'free',emit:()=>{}})
 const tick=async(ms=4000)=>{now+=ms;r.accept(s,false);await settle()}
 return {tick,p,calls,net,r,s}
}
test('hidden desktop maintains session, respects pin scope, lock, sleep, disconnect and account changes',async t=>{
 const {tick,p,calls,r,s}=fixture(t)
 await tick()
 await tick()
 assert.deepEqual(calls,{probes:[],devices:1,primary:1,dns:0,renew:0})
 p.smart=true;p.autoDNS=true;p.history=true;r.configure()
 r.context({site:'site',owner:'self',pins:['a'],overview:'a'})
 await tick()
 assert.equal(calls.dns,1)
 assert.equal(r.view(s).past.count,1)
 await tick(25*60000)
 assert.equal(calls.renew,1)
 assert.deepEqual(calls.probes,['a','a'])
 r.lock(true);await tick(60000);r.lock(false)
 r.pause(true);await tick(60000);r.pause(false)
 s.state='Stopped';await tick(60000)
 s.state='Running';s.account='next';await tick(60000)
 assert.equal(calls.probes.length,2)
 assert.deepEqual(r.view(s).samples,[])
})
test('identity change while probing discards previous sample',async t=>{
 const {tick,p,r,s,net}=fixture(t)
 let finish
 net.probe=()=>new Promise(resolve=>{finish=resolve})
 p.smart=true;p.targets='all'
 await tick()
 s.siteId='second'
 await tick()
 finish({sent:3,received:3,ms:4})
 await settle()
 assert.deepEqual(r.view(s).samples,[])
})
test('updates are opt-in, daily, unmetered, cached and revalidated before use',async t=>{
 const profile=temp(t),p={...defaults}
 let checks=0,downloads=0,installs=0,now=Date.now()
 const release={available:true,latest:'9.0.0',sha256:crypto.createHash('sha256').update('valid').digest('hex')}
 const a=automatic({p,profile,clock:()=>now,available:()=>true,notify:()=>{},
   check:async()=>{checks++;return release},
   download:async()=>{
     downloads++
     const file=path.join(fs.mkdtempSync(path.join(profile,'download')),'test')
     fs.writeFileSync(file,'valid')
     return file
   },install:async()=>{installs++;return {ok:true}}})
 await a.tick(false,'free',true)
 assert.equal(checks,0)
 p.autoCheck=p.autoDownload=true
 await a.tick(false,'metered',true)
 assert.equal(downloads,0)
 await a.tick(false,'free',false)
 assert.equal(downloads,1)
 assert.equal(checks,1)
 assert.equal(installs,0)
 const file=await a.take(release)
 assert.equal(fs.readFileSync(file,'utf8'),'valid')
 now+=86400000
 await a.tick(false,'free',true)
 const folder=fs.readdirSync(profile).find(f=>f.startsWith('download')&&f!==path.basename(path.dirname(file)))
 fs.writeFileSync(path.join(profile,folder,'test'),'corrupt')
 await assert.rejects(a.take(release))
})
test('scheduled install requires foreground and is attempted once within the maintenance hour',async t=>{
 const profile=temp(t),now=new Date(2026,0,1,3,15).getTime()
 const p={...defaults,autoCheck:true,autoDownload:true,scheduledInstall:true}
 let installs=0
 const a=automatic({p,profile,clock:()=>now,available:()=>true,notify:()=>{},
   check:async()=>({available:true,sha256:'fixture',latest:'2.0.0'}),
   download:async()=>path.join(fs.mkdtempSync(path.join(profile,'download')),'test'),
   install:async()=>{installs++;return {cancel:true}}})
 await a.tick(false,'free',false)
 assert.equal(installs,0)
 await a.tick(false,'free',true)
 await a.tick(false,'free',true)
 assert.equal(installs,1)
 a.close()
})
test('disabled recovery never rebinds; automatic probing never tests TCP',async t=>{
 const {tick,r,net,p,s,calls}=fixture(t)
 let binds=0,now=0
 net.rebind=()=>binds++
 const recovery=require('../desktop/recovery').recovery(net,{available:()=>false,clock:()=>now})
 await recovery.observe({...s,self:{...s.self,online:false}})
 now=120000
 await recovery.observe({...s,self:{...s.self,online:false}})
 assert.equal(binds,0)
 p.smart=true;p.targets='all'
 net.service=()=>assert.fail('automatic TCP check')
 await tick()
 await tick(8000)
 assert.deepEqual(calls.probes,['a','b'])
 r.pause(true)
})

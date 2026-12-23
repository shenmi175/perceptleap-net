const test=require('node:test')
const assert=require('node:assert/strict')
const {server,engine}=require('../desktop/engine')
const {project,resolveDevice,diagnose,reader}=require('../desktop/network')
const prefs={ControlURL:server,WantRunning:true,CorpDNS:true}
const ip='100.64.0.8',ipv6='fd7a:115c:a1e0::8'
const node={ID:'a',OS:'linux',UserID:5,Online:true,DNSName:'host.mesh.test.',TailscaleIPs:[ipv6,ip]}
const raw={BackendState:'Running',CurrentTailnet:{MagicDNSSuffix:'mesh.test',MagicDNSEnabled:true},Self:node,
 Peer:{a:{...node,ID:'b',TailscaleIPs:['100.64.0.9']},b:{...node,ID:'other',UserID:6}}}
const snapshot=project(raw,prefs)
const ref={siteId:snapshot.siteId,nodeId:'a'}
test('stable scoped identity with duplicate names and changing addresses',()=>{
 assert.deepEqual(snapshot.peers.map(n=>n.nodeId),['b'])
 assert.equal(resolveDevice(snapshot,{...ref,nodeId:'other'}),null)
 assert.equal(resolveDevice(snapshot,{...ref,siteId:'unknown'}),null)
 assert.equal(resolveDevice({...snapshot,state:'Stopped'},ref),null)
 assert.equal(resolveDevice(snapshot,ref).ip,ip)
 assert.equal(snapshot.self.path,'unknown')
 const v6=project({...raw,Self:{...node,TailscaleIPs:[ipv6,ipv6,'bogus']}},prefs)
 assert.deepEqual(resolveDevice(v6,ref).addresses,[ipv6])
 assert.equal(v6.self.ip,ipv6)
 const unknown=project({...raw,Self:{...node,ID:null}},prefs)
 assert.equal(resolveDevice(unknown,ref),null)
 assert.equal(resolveDevice(unknown,{...ref,nodeId:null}),null)
})
test('OS resolver checks exact absolute names, normalizes IPv6 and detects wrong answers',async()=>{
 async function run(...addresses){
   return diagnose(snapshot,ref,{interfaces:{},query:async name=>{
     assert.equal(name,'host.mesh.test.')
     return addresses.map(address=>({address}))
   }})
 }
 assert.equal((await run(ip,'fd7a:115c:a1e0:0:0:0:0:8')).code,'ok')
 assert.deepEqual((await run(ip)).missing,[ipv6])
 assert.equal((await run(ip)).code,'partial')
 assert.equal((await run('127.0.0.1',ip)).code,'conflict')
 assert.equal((await run()).code,'unresolved')
 const opts={interfaces:{},query:()=>new Promise(()=>{}),timeout:5}
 assert.equal((await diagnose(snapshot,ref,opts)).code,'timeout')
})
test('DNS never queries unauthorized targets, wrong suffix or disabled settings',async()=>{
 let calls=0
 const opts={interfaces:{},query:async()=>{calls++;return []}}
 for(const [input,code] of [[{dnsEnabled:false},'disabled'],[{magicDNS:false},'disabled'],[{suffix:'other.test'},'missing'],[{state:'Stopped'},'unavailable']])
   assert.equal((await diagnose({...snapshot,...input},ref,opts)).code,code)
 assert.equal((await diagnose(snapshot,{...ref,nodeId:'other'},opts)).code,'unavailable')
 assert.equal(calls,0)
})
test('overlap warnings exclude the current virtual interface',async()=>{
 const interfaces={tun:[{address:ip,cidr:ip+'/10'}],eth:[{address:'100.64.0.35',cidr:'100.64.0.35/24'}]}
 const opts={interfaces,query:async()=>[{address:'100.64.0.9'}]}
 const result=await diagnose(snapshot,{...ref,nodeId:'b'},opts)
 assert.deepEqual(result.overlap,['100.64.0.9'])
 delete interfaces.eth
 assert.deepEqual((await diagnose(snapshot,ref,opts)).overlap,[])
})
test('coalesced status discards stale reads after resume and does not cache failures',async()=>{
 let resolve,calls=0
 const q=reader(()=>{calls++;return calls===1?new Promise(r=>resolve=r):'fresh'})
 const a=q.status(),b=q.status()
 await Promise.resolve()
 assert.equal(calls,1)
 q.invalidate()
 resolve('old')
 assert.deepEqual(await Promise.all([a,b]),['fresh','fresh'])
 assert.equal(calls,2)
 let fail=true
 const r=reader(()=>{if(fail)throw Error('offline');return 'online'})
 await assert.rejects(r.status())
 fail=false
 assert.equal(await r.status(),'online')
})
test('refresh never reconnects stopped user, explicit resume preserves all flags',async()=>{
 const changes=[]
 let current={...raw,BackendState:'Stopped'}
 const net=engine('test',async(_,args)=>{
   const [,cmd,...rest]=args
   if(cmd==='debug'||cmd==='status')return {stdout:JSON.stringify(cmd==='debug'?prefs:current)}
   changes.push([cmd,...rest])
   return {stdout:''}
 })
 await net.status()
 net.invalidate()
 await net.status()
 assert.deepEqual(changes,[])
 await net.action('connect')
 current=raw
 await net.action('dns',false)
 await net.action('disconnect')
 assert.deepEqual(changes,[['up'],['set','--accept-dns=false'],['down']])
})
test('startup snapshot never exposes stale peers or marks an uninitialized site foreign',()=>{
 assert.deepEqual(project({...raw,BackendState:'NoState'},{}),{state:'NoState',peers:[]})
})
test('network map drives visibility, while NAS tags only select display labels',()=>{
 const shared={...node,UserID:33,InNetworkMap:true,Tags:['tag:islet-app'],ID:'app'}
 const s=project({...raw,Peer:{...raw.Peer,shared,
   storage:{...shared,ID:'store',Tags:['tag:islet-storage']},
   cross:{...shared,Tags:[],ID:'cross'},
   stale:{...shared,ID:'missing',InNetworkMap:false},
   ambiguous:{...shared,ID:'bad',Tags:['tag:islet-app','tag:islet-storage']},
   other:{...shared,UserID:node.UserID,ID:'internal',Tags:['tag:different']}}},prefs)
 assert.deepEqual(s.shared.map(n=>n.role),['app','storage','shared','shared','shared'])
 assert.deepEqual(s.peers.map(n=>n.nodeId),['b'])
 const target={siteId:s.siteId,nodeId:'store'}
 assert.equal(resolveDevice(s,target).role,'storage')
 assert.equal(resolveDevice(snapshot,target),null)
})

test('stopped engine retains local ID for management without exposing peer data',()=>{
 const s=project({...raw,BackendState:'Stopped',Self:null},{...prefs,Config:{NodeID:'stable'}})
 assert.equal(s.self.nodeId,'stable')
 assert.deepEqual(s.peers,[])
 assert.deepEqual(s.shared,[])
})
test('compare system and MagicDNS by assigned family without querying absent AAAA',async()=>{
 const {compareDNS}=require('../desktop/network')
 let count=0
 const resolver={resolve4:async name=>{assert.equal(name,'host.mesh.test.');count++;return [ip]},resolve6:async()=>[ipv6]}
 const r=await compareDNS(snapshot,ref,{code:'partial',actual:[ip]},resolver)
 assert.deepEqual(r.checks,[{family:4,system:'ok',engine:'ok'},{family:6,system:'missing',engine:'ok'}])
 resolver.resolve6=async()=>{throw Object.assign(Error(),{code:'ENODATA'})}
 const only4=await compareDNS(snapshot,ref,{code:'partial',actual:[ip]},resolver)
 assert.equal(only4.checks[1].engine,'missing')
 assert.equal(only4.code,'ipv4')
 const single=project({...raw,Self:{...node,TailscaleIPs:[ip]}},prefs)
 assert.equal((await compareDNS(single,ref,{code:'ok',actual:[ip]},resolver)).checks.length,1)
 assert.equal((await compareDNS({...single,stale:true},ref,{code:'ok'},resolver)).checks,undefined)
 assert.equal(count,3)
})

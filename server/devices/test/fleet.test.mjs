import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fleet} from '../fleet.mjs'
import {routes,change} from '../policy.mjs'
const code='a'.repeat(48)
const pair=(f,routes)=>f.authorizePair('admin',{name,routes,ticket:createHash('sha256').update(code).digest('hex'),until:Date.now()+300000},()=>{})
const name='one',tag='tag:islet-server-one'
const base={action:'accept',src:['autogroup:member'],dst:['autogroup:self:*']}
function setup(){
 const nodes=[{name:'user',user:{id:1},ipAddresses:['100.64.0.1','fd7a:115c:a1e0::1'],id:'1'}]
 const state={nodes,p:{acls:[base]}}
 const f=fleet(async(path,m,b)=>{
  if(path==='policy'&&m==='PUT')state.p=JSON.parse(b.policy)
  if(path==='preauthkey')return {preAuthKey:{key:'only-once'}}
  return {nodes,policy:JSON.stringify(state.p)}
 },':memory:',()=>createHash('sha256').update('admin').digest('hex'))
 return {state,f,admin:(op,c={})=>f('admin',{op,name,...c},()=>{})}
}
test('role, fresh identity, enrollment cancellation and agent isolation',async()=>{
 const {f,admin}=setup()
 await assert.rejects(f('other',{op:'list'}),/fleetAdmin/)
 await assert.rejects(f(null,{op:'grant'}),/forbidden/)
 await assert.rejects(f('admin',{op:'issue',name},()=>{}),/primary/)
 await pair(f,'')
 await admin('cancel')
 await assert.rejects(f(null,{op:'claim',code,name,routes:''}),/ended/)
})
test('one use, bound service map, no stale grants, revoke while offline',async()=>{
 const {state,f,admin}=setup()
 const routes='443=web:8080'
 await pair(f,routes)
 const claim={op:'claim',code,name,routes}
 await assert.rejects(f(null,{...claim,routes:''}),/ended/)
 const {token}=await f(null,claim)
 await assert.rejects(f(null,claim),/ended/)
 state.nodes.push({name,tags:[tag],online:true,id:'2'})
 const report={op:'report',name,id:'2',token,health:['connected']}
 await assert.rejects(f(null,{...report,token:'bad'}),/forbidden/)
 await f(null,report)
 const s=await admin('list')
 assert.equal(s.servers[0].services[0].tcp,'connected')
 assert(!JSON.stringify(s).includes(token))
 const cmd={ids:['1'],port:443,revision:s.revision}
 await assert.rejects(admin('grant',{...cmd,port:80}),/stale/)
 await admin('grant',cmd)
 assert.deepEqual(state.p.acls[1].src,state.nodes[0].ipAddresses)
 await assert.rejects(admin('grant',cmd),/stale/)
 state.nodes[1].online=false
 const offline=await admin('list')
 assert.equal(offline.servers[0].services[0].tcp,'unknown')
 await admin('grant',{...cmd,revision:offline.revision,ids:[]})
 assert.deepEqual(state.p.acls,[base])
})
test('reject invalid mapping and never rewrite mixed manual ACLs',()=>{
 for(const r of ['22=localhost:22','1=a:1,1=b:2','0=web:1','22=10.0.0.1:22'])assert.throws(()=>routes(r))
 assert.throws(()=>change({tagOwners:{[tag]:[]},acls:[{...base,dst:[tag+':*']}]},name,[],80,[]))
})

import {pairing} from '../pairing.mjs'
import keys from '../../../desktop/pair-keys.js'
test('server pairing uses signed primary approval without a browser session',async()=>{
 const {f,state}=setup(), key=keys.generate(),origin='https://net.test'
 const owner={user:{provider:'oidc',providerId:'admin'},id:1,machineKey:'test',online:true}
 const pairs=pairing(async()=>({node:owner}),':memory:',origin,Date.now,f)
 const command=(op,extra)=>({action:op,proof:keys.proof(key,origin,{op,id:'1',scope:'pair-v1',...extra})})
 const run=(op,extra,step=()=>{})=>pairs.handle('admin',command(op,extra),step)
 await run('setPrimary')
 const {number,code,invite}=await run('issue',{pin:true})
 assert.match(code,/^[0-9]{6}$/)
 const start={op:'pairStart',name,number,code,routes:''}
 const {ticket,match}=pairs.agent(start,'local')
 assert.throws(()=>pairs.agent(start,'local'),/code/)
 const poll={op:'pairPoll',name,number,ticket,routes:''}
 assert.equal(pairs.agent(poll).state,'pending')
 assert.throws(()=>pairs.agent({...poll,routes:'443=web:8080'}),/ended/)
 const {ref,os}=await run('pending')
 assert.equal(os,'server')
 const approve={ref,match,server:true}
 await assert.rejects(pairs.device(command('approve',{...approve,server:false})),/fleetAdmin/)
 owner.online=false
 await assert.rejects(pairs.device(command('approve',approve)),/owner/)
 owner.online=true
 await assert.rejects(pairs.device(command('approve',{...approve,ref:'wrong'})),/ended/)
 await assert.rejects(run('approve',approve,()=>{throw Error('reauth')}),/reauth/)
 assert.equal(pairs.agent(poll).state,'pending')
 const signed=command('approve',approve)
 await pairs.device(signed)
 await assert.rejects(pairs.device(signed),/replay/)
 const status=()=>pairs.device(command('pending',{invite,followServer:true}))
 await assert.rejects(pairs.device(command('pending',{invite:'wrong',followServer:true})),/ended/)
 assert.equal((await status()).state,'starting')
 const {key:preauth,token}=await pairs.agent(poll)
 assert.equal(preauth,'only-once')
 assert.equal((await status()).state,'starting')
 state.nodes.push({name,tags:[tag],online:false,id:'16'})
 await f(null,{op:'report',name,token,id:'16',health:[]})
 assert.equal((await status()).state,'starting')
 state.nodes[1].online=true
 assert.deepEqual(await status(),{ok:true,name,os:'server',state:'online',nodeId:'16'})
 state.nodes[1].tags=['tag:other']
 assert.equal((await status()).state,'starting')
 await assert.rejects(pairs.agent(poll),/ended/)
})

test('only the configured administrator may pair a server and grants still require reauth',async()=>{
 const {f}=setup()
 await assert.rejects(f.authorizePair('other',{name,routes:'',until:Date.now()+300000,ticket:'x'}),/fleetAdmin/)
 for(const op of ['grant','cancel'])
   await assert.rejects(f('admin',{op,name},()=>{throw Error('reauth')}),/reauth/)
})
test('native host has no implicit grants, validates ports and reverts to isolated mode',async()=>{
 const {state,f,admin}=setup()
 await pair(f,'')
 const {token}=await f(null,{op:'claim',code,name,routes:''})
 state.nodes.push({name,tags:[tag],online:true,id:'2'})
 const report={op:'report',name,id:'2',token,health:[]}
 await f(null,report)
 const cmd={ids:['1'],port:22,revision:(await admin('list')).revision}
 await assert.rejects(admin('grant',cmd),/stale/)
 await assert.rejects(f(null,{...report,kind:'native',id:'3'}))
 await f(null,{...report,kind:'native'})
 await assert.rejects(admin('grant',cmd),/stale/)
 cmd.revision=(await admin('list')).revision
 assert.deepEqual(state.p.acls,[base])
 for(const port of [0,65536,'22',1.1])await assert.rejects(admin('grant',{...cmd,port}),/stale/)
 await admin('grant',cmd)
 const list=await admin('list')
 assert.equal(list.servers[0].native,true)
 assert.deepEqual(list.servers[0].services,[{port:22,target:'host',tcp:'unknown',ids:['1']}])
 await admin('grant',{...cmd,revision:list.revision,ids:[]})
 await f(null,report)
 assert.equal((await admin('list')).servers[0].native,false)
 assert.deepEqual(state.p.acls,[base])
})

import {inventory} from '../inventory.mjs'
test('personal removal revokes both explicit directions before releasing addresses, preserves account rules',async()=>{
 const subject='https://id.test/user1'
 const personal={id:'1',name:'client',ipAddresses:['100.64.0.37','fd7a:115c:a1e0::25'],user:{provider:'oidc',providerId:subject,id:1}}
 const nodes=[personal]
 let p={acls:[base]},removed=false
 async function controller(path,method,body){
  if(path==='policy'&&method==='PUT')p=JSON.parse(body.policy)
  if(path==='preauthkey')return {preAuthKey:{key:'one-use'}}
  if(path==='node/1'&&method==='DELETE'){
   assert.equal(p.acls.length,2)
   assert.deepEqual(p.acls[1].src,[subject+'@'])
   removed=true
  }
  return {nodes,node:personal,policy:JSON.stringify(p)}
 }
 const f=fleet(controller,':memory:',()=>createHash('sha256').update(subject).digest('hex'))
 const devices=inventory(controller,':memory:',f.release)
 const admin=async(op,options={})=>f(subject,{op,name,...options},()=>{})
 await f.authorizePair(subject,{name,routes:'',ticket:createHash('sha256').update(code).digest('hex'),until:Date.now()+300000})
 const {token}=await f(null,{op:'claim',code,name,routes:''})
 nodes.push({name,tags:[tag],online:true,id:'2'})
 await f(null,{op:'report',name,id:'2',token,health:[],kind:'native'})
 async function grant(options){
  return admin('grant',{revision:(await admin('list')).revision,ids:['1'],...options})
 }
 await grant({port:22,account:true,ids:[]})
 await grant({port:80})
 await grant({port:80,reverse:true})
 await assert.rejects(grant({port:22,reverse:true,account:true,ids:[]}),/stale/)
 const del={action:'delete',id:'1',value:'client',revision:(await devices(subject,{action:'list'})).devices[0].revision}
 p.acls.push({action:'accept',src:['100.64.0.37'],dst:['tag:manual:443']})
 await assert.rejects(devices(subject,del),/referenced/)
 assert.equal(removed,false)
 assert.equal(p.acls.length,5)
 p.acls.pop()
 await devices(subject,del)
 assert(removed)
})

test('server metadata and deletion require fresh authorization, exact node and a safe policy',async()=>{
 const {f,admin,state}=setup()
 await pair(f,'')
 const {token}=await f(null,{op:'claim',code,name,routes:''})
 state.nodes.push({name,id:'2',online:true,tags:[tag]})
 await f(null,{op:'report',name,id:'2',token,health:[],kind:'native'})
 const revision=(await admin('list')).revision
 for(const op of ['rename','note','remove']){
  await assert.rejects(f('other',{op,name},()=>{}),/fleetAdmin/)
  await assert.rejects(f('admin',{op,name},()=>{throw Error('reauth')}),/reauth/)
  await assert.rejects(admin(op,{revision,nodeId:'9',value:name}),/stale/)
 }
 await assert.rejects(admin('rename',{revision,nodeId:'2',value:'user'}),/duplicate/)
 await assert.rejects(admin('note',{revision,nodeId:'2',value:'a\nb'}),/invalid/)
 await admin('note',{revision,nodeId:'2',value:'边缘网关'})
 await assert.rejects(admin('remove',{revision,nodeId:'2',value:name}),/stale/)
 state.p.acls.push({action:'accept',src:['*'],dst:[tag+':*']})
 const list=await admin('list')
 assert.equal(list.servers[0].locked,true)
 await assert.rejects(admin('remove',{revision:list.revision,nodeId:'2',value:name}),/policy/)
 assert.equal((await admin('list')).servers[0].note,'边缘网关')
})

test('group membership updates both directions, retains independent TCP rules and rejects drift',async()=>{
 const {f,state,admin}=setup()
 await pair(f,'')
 const {token}=await f(null,{op:'claim',code,name,routes:''})
 state.nodes.push({name,tags:[tag],online:true,id:'2'},{name:'other',id:'3',user:{id:2},ipAddresses:['100.64.0.3']})
 await f(null,{op:'report',kind:'native',id:'2',token,name,health:[],auto:true,version:'0.33.0'})
 const mutate=async(op,c)=>admin(op,{revision:(await admin('list')).revision,...c})
 await assert.rejects(mutate('group',{label:'bad',ids:['2']}),/invalid/)
 await mutate('group',{label:'测试',ids:['1']})
 const {groups:[g]}=await admin('list')
 await mutate('grant',{port:22,ids:['1']})
 for(const reverse of [true,false])await mutate('grant',{port:22,proto:'udp',reverse,group:g.id,ids:[]})
 assert.equal((await admin('list')).groups[0].rules.length,2)
 await mutate('group',{group:g.id,label:'测试',ids:['3']})
 const {servers:[s]}=await admin('list')
 assert.deepEqual(s.services.find(x=>!x.proto).ids,['1'])
 assert.deepEqual(s.services.find(x=>x.proto==='udp').ids,['3'])
 assert.deepEqual(s.outbound[0].ids,['3'])
 assert.equal(s.agentVersion.auto,1)
 const udp=state.p.acls.find(r=>r.proto==='udp'&&r.src.includes('100.64.0.3'))
 udp.src=state.nodes[0].ipAddresses
 await assert.rejects(mutate('ungroup',{group:g.id}),/policy/)
 udp.src=['100.64.0.3']
 await mutate('ungroup',{group:g.id})
 assert.equal(state.p.acls.length,2)
 assert.equal(state.p.acls[1].proto,'tcp')
 await assert.rejects(mutate('grant',{port:22,ids:[],proto:'sctp'}),/invalid/)
 await assert.rejects(f(null,{op:'update',name,token:'bad'}),/forbidden/)
 assert.equal((await f(null,{op:'update',name,token})).ok,true)
})

test('one-way server grants are independent from personal access and removed with either endpoint',async()=>{
 const me='https://identity.test/account'
 for(const remove of ['source','target']){
  const nodes=[],s={p:{acls:[base]}}
  const f=fleet(async(path,m,b)=>{
    if(path==='policy'&&m==='PUT')s.p=JSON.parse(b.policy)
    if(path==='preauthkey')return {preAuthKey:{key:'once'}}
    if(m==='DELETE')nodes.splice(nodes.findIndex(v=>'node/'+v.id===path),1)
    return {nodes,policy:JSON.stringify(s.p)}
  },':memory:',()=>createHash('sha256').update(me).digest('hex'))
  const list=()=>f(me,{op:'list'})
  const act=async(op,c)=>f(me,{op,revision:(await list()).revision,...c},()=>{})
  for(const [id,name,routes] of [['1','source',''],['2','target','443=web:8443'],['3','backup','']]){
    await f.authorizePair(me,{name,routes,ticket:createHash('sha256').update(code).digest('hex'),until:Date.now()+300000})
    const {token}=await f(null,{op:'claim',name,code,routes})
    nodes.push({id,name,tags:['tag:islet-server-'+name],online:true,machineKey:'key'+id})
    await f(null,{op:'report',id,name,token,kind:routes?'docker':'native',health:routes?['connected']:[]})
  }
  nodes.push({name:'user',id:'4',user:{provider:'oidc',providerId:me,id:1},ipAddresses:['100.64.0.4']})
  const cmd={from:'1',to:'2',port:443,proto:'tcp',remove:false}
  const link=c=>act('serverLink',{...cmd,...c})
  await assert.rejects(f(me,{...cmd,op:'serverLink'},()=>{throw Error('reauth')}),/reauth/)
  for(const invalid of [{from:'2',to:'1'},{from:'4'},{port:80},{proto:'udp'},{from:'2'},{to:'1'},{remove:null}]){
    await assert.rejects(link(invalid))
  }
  await link({})
  await assert.rejects(link({}),/stale/)
  await link({to:'3',port:1111,proto:'udp'})
  await link({from:'3',to:'1',port:2222,proto:'udp'})
  const v=await list()
  assert.equal(v.serverLinks.length,3)
  assert(v.servers.every(r=>!r.locked))
  assert.equal(v.servers[0].outbound.length,0)
  await act('grant',{name:'target',ids:['4'],proto:'tcp',port:443})
  await act('grant',{name:'source',ids:['4'],proto:'udp',port:2222,reverse:true})
  await act('mode',(await act('previewMode',{mode:'restricted'})).preview)
  assert.equal((await list()).serverLinks.length,3)
  nodes[0].online=false
  await link({remove:true})
  await assert.rejects(link({}),/stale/)
  nodes[0].online=true
  await link({})
  await act('remove',{name:remove,value:remove,nodeId:remove==='source'?'1':'2'})
  assert.equal((await list()).serverLinks.length,remove==='source'?0:2)
  assert(!JSON.stringify(s.p).includes('tag:islet-server-'+remove))
  const events=(await f.audit.list(me,{scope:'site'})).items
  assert(events.some(e=>e.event==='serverLink'&&e.detail.revoked&&e.node==='2'&&e.detail.ids[0]==='1'))
 }
})

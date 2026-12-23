import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fleet} from '../fleet.mjs'
import {routes,change} from '../policy.mjs'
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
 await assert.rejects(f('admin',{op:'issue',name},()=>{throw Error('reauth')}),/reauth/)
 const {code}=await admin('issue',{routes:''})
 await admin('cancel')
 await assert.rejects(f(null,{op:'claim',code,name,routes:''}),/ended/)
})
test('one use, bound service map, no stale grants, revoke while offline',async()=>{
 const {state,f,admin}=setup()
 const routes='443=web:8080'
 const {code}=await admin('issue',{routes})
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

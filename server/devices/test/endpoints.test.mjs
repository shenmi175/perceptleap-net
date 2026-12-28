import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fleet} from '../fleet.mjs'

export const me='https://id.test/o/me'
const other='https://id.test/o/guest'
const self={action:'accept',src:['autogroup:member'],dst:['autogroup:self:*']}
const server={action:'accept',proto:'tcp',src:[me+'@'],dst:['tag:islet-server-app:22']}
const make=(id,subject)=>({
 id:String(id),name:'device-'+id,ipAddresses:['100.64.1.'+id,'fd7a:115c:a1e0::'+id],online:true,
 user:{id:subject===me?'1':'2',providerId:subject,provider:'oidc'},machineKey:'key'+id,createdAt:'2026-01-01'
})
export function setup(file=':memory:'){
 const s={nodes:[make(1,me),make(2,me),make(3,other)],p:{acls:[structuredClone(self),structuredClone(server)]},checks:0,writes:0}
 const api=async(path,method,body)=>{
   if(path==='policy/check'){
    s.checks++
    if(s.change)s.change()
    return {}
   }
   if(path==='policy'&&method==='PUT'){
    if(s.fail==='before')throw Error('before')
    s.p=JSON.parse(body.policy)
    s.writes++
    if(s.fail==='after')throw Error('after')
    return {}
   }
   if(path==='policy')return {policy:JSON.stringify(s.p)}
   if(path==='node')return {nodes:structuredClone(s.nodes)}
   throw Error(path)
 }
 const launch=()=>fleet(api,file,()=>createHash('sha256').update(me).digest('hex'))
 s.f=launch()
 const read=()=>s.f(me,{op:'list'})
 const act=async(op,c={})=>s.f(me,{op,revision:(await read()).revision,...c},()=>{})
 const mode=async mode=>act('mode',(await act('previewMode',{mode})).preview)
 return {s,read,act,mode,launch}
}
const row={to:'2',proto:'tcp',port:443,ids:['1']}
test('peers are staged until reviewed, directed, dual-stack, and independently revoked by protocol',async()=>{
 const {s,read,act,mode}=setup()
 assert.deepEqual((await read()).peers,{mode:'account',rules:[]})
 await act('peer',row)
 await act('peer',{...row,proto:'udp',ids:['3']})
 assert.equal(s.writes,0)
 const preview=(await act('previewMode',{mode:'restricted'})).preview
 assert.equal(preview.cross,1)
 assert.equal(preview.devices,3)
 assert.equal(s.checks,1)
 await assert.rejects(act('mode',{mode:'restricted'}),/stale/)
 await act('mode',preview)
 assert.deepEqual(s.p.acls,[server,
   {action:'accept',src:s.nodes[0].ipAddresses,proto:'tcp',dst:s.nodes[1].ipAddresses.map(ip=>ip+':443')},
   {action:'accept',src:s.nodes[2].ipAddresses,proto:'udp',dst:s.nodes[1].ipAddresses.map(ip=>ip+':443')}])
 s.nodes[1].online=false
 await act('peer',{...row,ids:[]})
 assert.equal(s.p.acls.length,2)
 assert.equal(s.p.acls[1].proto,'udp')
 await mode('account')
 assert.deepEqual(s.p.acls,[self,server])
 assert.equal((await read()).peers.rules.length,1)
 await assert.rejects(act('mode',preview),/stale/)
})
test('peer groups follow membership, forbid self access and remove the grant with the group',async()=>{
 const {s,read,act,mode}=setup()
 await act('group',{label:'work',ids:['1']})
 const [{id:group}]=(await read()).groups
 await act('peer',{...row,group,ids:[]})
 await mode('restricted')
 await act('group',{label:'work',group,ids:['3']})
 assert.deepEqual(s.p.acls[1].src,s.nodes[2].ipAddresses)
 await assert.rejects(act('group',{label:'work',group,ids:['2']}),/self/)
 await act('ungroup',{group})
 assert.deepEqual(s.p.acls,[server])
 assert.deepEqual((await read()).peers.rules,[])
})
test('unknown policies, partial ownership, stale identity or manual changes never get silently overwritten',async()=>{
 for(const edit of [
  s=>s.p.acls.push({...self,src:['*']}),
  s=>s.p.acls.push({...self,dst:['autogroup:self:80']}),
  s=>s.p.grants=[],
  s=>s.p.acls[1].src=['100.64.1.1'],
  s=>s.nodes[0].machineKey='replacement',
  s=>s.nodes[0].ipAddresses.shift()
 ]){
  const {s,act,mode,read}=setup()
  await act('peer',row)
  await mode('restricted')
  edit(s)
  await assert.rejects(read(),/policy/)
  assert.equal(s.writes,1)
 }
 const {s,act,mode}=setup()
 for(const args of [{port:0},{port:65536},{ids:['9']},{ids:['2']},{ids:['1','1']},{to:'4'},{proto:'ssh'}])
  await assert.rejects(act('peer',{...row,...args}))
 await act('peer',row)
 const proposal=await act('previewMode',{mode:'restricted'})
 s.change=()=>{s.p.acls.push({...server,dst:['tag:extra:123']})}
 await assert.rejects(act('mode',proposal.preview),/stale/)
 assert.equal(s.writes,0)
 await assert.rejects(s.f(other,{op:'peer',...row},()=>{}),/fleetAdmin/)
 await assert.rejects(s.f(me,{op:'mode'},()=>{throw Error('reauth')}),/reauth/)
})
test('recover peer and group metadata after ambiguous policy responses or a service restart',async t=>{
 const base=mkdtempSync(join(tmpdir(),'islet-peer-'))
 t.after(()=>rmSync(base,{recursive:true,force:true}))
 const {s,act,mode,launch,read}=setup(join(base,'devices.db'))
 await act('group',{label:'test',ids:['1']})
 const [{id:group}]=(await read()).groups
 await act('peer',{...row,ids:[],group})
 await mode('restricted')
 for(const when of ['before','after']){
  s.fail=when
  await assert.rejects(act('group',{group,label:'test',ids:['3']}),new RegExp(when))
  s.f=launch()
  const v=await read()
  assert.deepEqual(v.groups[0].ids,when==='before'?['1']:['3'])
  assert.deepEqual(v.peers.rules[0].ids,v.groups[0].ids)
 }
})
test('personal release strips explicit sources and targets, including dormant rules',async()=>{
 for(const disabled of [true,false]){
  const {s,read,act,mode}=setup()
  await act('peer',row)
  await act('peer',{...row,to:'3',ids:['1','2']})
  if(!disabled)await mode('restricted')
  await s.f.release(me,'2',async()=>{s.nodes.splice(1,1)})
  const v=await read()
  assert.equal(v.peers.rules.length,1)
  assert.deepEqual(v.peers.rules[0].ids,['1'])
  assert(!JSON.stringify(s.p).includes('100.64.1.2'))
 }
})
test('an interrupted DELETE or PUT response cannot resurrect group members or service entries',async t=>{
 for(const during of ['delete','response']){
   const base=mkdtempSync(join(tmpdir(),'islet-remove-'))
   t.after(()=>rmSync(base,{recursive:true,force:true}))
   const {s,read,act,mode,launch}=setup(join(base,'devices.db'))
   await act('group',{label:'test',ids:['1','3']})
   const [{id:group}]=(await read()).groups
   await act('peer',{...row,ids:[],group})
   await act('publish',{label:'Files',proto:'tcp',port:123,to:'1'})
   await mode('restricted')
   if(during==='response')s.fail='after'
   await assert.rejects(s.f.release(me,'1',async()=>{throw Error('interrupted')}),/interrupted|after/)
   s.fail=''
   s.f=launch()
   const v=await read()
   assert.deepEqual(v.groups[0].ids,['3'])
   assert.deepEqual(v.peers.rules[0].ids,['3'])
   assert.deepEqual(v.services,[])
   await s.f.release(me,'1',async()=>{s.nodes.shift()})
   assert.equal((await read()).devices.length,2)
 }
})

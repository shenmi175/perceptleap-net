// Only the OIDC mapping is simulated. Actual Headscale owns both engine nodes.
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fleet} from '../fleet.mjs'
import {inventory} from '../inventory.mjs'
import {headscale} from '../inventory.mjs'
import {pairing} from '../pairing.mjs'
import keys from '/lab-keys.cjs'
const mobile=process.env.MOBILE_LAB==='1'
const origin=mobile?'https://net.lab.test':process.env.LAB_URL
const request=headscale(process.env.LAB_URL,readFileSync('/lab-token','utf8').trim())
const subject='https://id.test/u'
const api=async(...args)=>{
 const r=await request(...args)
 for(const node of r.nodes||[r.node])if(node?.user?.name==='owner'){
   node.user.provider='oidc'
   node.user.providerId=subject
 }
 return r
}
const servers=fleet(api,':memory:',()=>createHash('sha256').update(subject).digest('hex'))
const manage=inventory(api,':memory:',servers.release)
const service=pairing(api,':memory:',origin,Date.now,servers)
const primary=keys.generate(),guest=keys.generate()
const id=String((await request('node')).nodes[0].id)
const action=(op,fields={})=>{
 const body={action:op,proof:keys.proof(primary,origin,{scope:'pair-v1',op,id,...fields})}
 return op==='setPrimary'?service.handle(subject,body,()=>{}):service.device(body)
}
await action('setPrimary')
const invite=await action('issue',{single:true})
const phone=mobile?await (await import('./mobile-lab.mjs')).androidClient(origin,service,id):null
try{
  const {ticket,number}=phone?await phone.call('reserve',{number:invite.number,code:invite.code}):service.guest({number:invite.number,code:invite.code,action:'reserve',proof:keys.proof(guest,origin,
    {op:'reserve',number:invite.number,directory:'catalog-v1'})})
  const authId=JSON.parse(readFileSync('/status')).AuthURL.split('/').pop()
  // Exercise the Android v2 wire format on the disposable Linux engine.
  const attach=()=>phone?phone.call('attach',{authId}):service.guest({action:'attach',number,ticket,proof:keys.proof(guest,origin,{op:'attach',ticket,authId,os:'android',retry:true,name:'lab-new'})})
  const {match}=await attach()
  assert.equal((await attach()).match,match)
  const {ref}=await action('pending')
  const approval=await action('approve',{ref,match,single:true,server:false})
  assert(approval.ok)
  await action('primaryStatus')
  const receipt=phone?await phone.call('poll'):service.guest({action:'poll',number,ticket,proof:keys.proof(guest,origin,{op:'poll',ticket})})
  assert.equal(receipt.state,'approved')
  const nodes=(await request('node')).nodes
  assert.equal(nodes.length,2)
  assert.equal(approval.nodeId,String(nodes[1].id))
  assert.equal((await action('pending')).nodeId,approval.nodeId)
  assert.equal(nodes[1].user.id,nodes[0].user.id)
  await assert.rejects(action('approve',{ref,match,single:true,server:false}))
  console.log('Headscale targeted registration OK')
  for(let i=0;i<40;i++){
   if((await request('node/'+approval.nodeId)).node.online)break
   await new Promise(r=>setTimeout(r,500))
  }
  const catalog=()=>phone?phone.call('directory',{id:approval.nodeId}):service.directory({action:'directory',proof:keys.proof(guest,origin,{scope:'catalog-v1',op:'directory',id:approval.nodeId})})
  const admin=async(op,c={})=>servers(subject,{op,revision:(await servers(subject,{op:'list'})).revision,...c},()=>{})
  await admin('publish',{to:id,label:'Desktop',proto:'https',port:443})
  assert.equal((await catalog()).items[0].label,'Desktop')
  await admin('peer',{to:id,ids:[approval.nodeId],proto:'tcp',port:443})
  const {preview}=await admin('previewMode',{mode:'restricted'})
  await admin('mode',preview)
  assert.equal((await catalog()).items.length,1)
  await admin('peer',{to:id,ids:[],proto:'tcp',port:443})
  assert.equal((await catalog()).items.length,0)
  await admin('peer',{to:id,ids:[approval.nodeId],proto:'tcp',port:443})
  const original=(await manage(subject,{action:'list'})).devices.find(d=>d.id===id)
  const loss={action:'lost',id,revision:original.revision,value:original.name,localId:approval.nodeId}
  await service.mutate(subject,loss,lost=>assert.equal(lost,true),revoke=>manage(subject,loss,revoke))
  assert.equal(service.primaryId(subject),undefined)
  assert.equal((await request('node')).nodes.length,1)
  assert.equal((await catalog()).items.length,0)
  assert.deepEqual((await admin('list')).peers,{mode:'restricted',rules:[]})
  assert.equal((await admin('list')).services.length,0)
  await assert.rejects(action('issue',{single:true}),/primary/)
  console.log('Directory proof + actual ACL withdrawal + lost primary expiration, deletion and key revocation OK')
  if(phone)console.log('Android Go bridge + signed discovery + HTTP pairing, approval and directory OK')
}finally{await phone?.close()}

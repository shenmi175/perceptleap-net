// Only the OIDC mapping is simulated. Actual Headscale owns both engine nodes.
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {headscale} from '../inventory.mjs'
import {pairing} from '../pairing.mjs'
import keys from '/lab-keys.cjs'
const origin=process.env.LAB_URL
const request=headscale(origin,readFileSync('/lab-token','utf8').trim())
const subject='https://id.test/u'
const api=async(...args)=>{
 const r=await request(...args)
 if(r.node&&r.node.user.name==='owner'){
   r.node.user.provider='oidc'
   r.node.user.providerId=subject
 }
 return r
}
const service=pairing(api,':memory:',origin)
const primary=keys.generate(),guest=keys.generate()
const id=String((await request('node')).nodes[0].id)
const action=(op,fields={})=>{
 const body={action:op,proof:keys.proof(primary,origin,{scope:'pair-v1',op,id,...fields})}
 return op==='setPrimary'?service.handle(subject,body,()=>{}):service.device(body)
}
await action('setPrimary')
const {number,code}=await action('issue')
const {ticket}=service.guest({number,code,action:'reserve',proof:keys.proof(guest,origin,{op:'reserve',number})})
const authId=JSON.parse(readFileSync('/status')).AuthURL.split('/').pop()
// Exercise the Android v2 wire format on the disposable Linux engine.
const attach=()=>service.guest({action:'attach',number,ticket,proof:keys.proof(guest,origin,{op:'attach',ticket,authId,os:'android',retry:true,name:'lab-new'})})
const {match}=attach()
assert.equal(attach().match,match)
const {ref}=await action('pending')
const approval=await action('approve',{ref,match})
assert(approval.ok)
await action('primaryStatus')
const receipt=service.guest({action:'poll',number,ticket,proof:keys.proof(guest,origin,{op:'poll',ticket})})
assert.equal(receipt.state,'approved')
const nodes=(await request('node')).nodes
assert.equal(nodes.length,2)
assert.equal(approval.nodeId,String(nodes[1].id))
assert.equal((await action('pending')).nodeId,approval.nodeId)
assert.equal(nodes[1].user.id,nodes[0].user.id)
await assert.rejects(action('approve',{ref,match}))
console.log('Headscale targeted registration OK')

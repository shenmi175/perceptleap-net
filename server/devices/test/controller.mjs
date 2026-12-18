// Run only inside the isolated lab. The fixture principal substitutes for OIDC.
import {headscale,inventory} from '../inventory.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const request=headscale(process.env.LAB_URL,readFileSync('/lab-token','utf8').trim())
const subject='https://identity.test/user'
const users=await request('node')
assert.equal(users.nodes.length,2)
const owner=users.nodes.find(n=>n.name==='lab-owner')
assert(owner&&owner.user.name==='owner')
const map=node=>node.user.name==='owner'?{...node,user:{...node.user,provider:'oidc',providerId:subject}}:node
const manage=inventory(async(path,method)=>{
 const result=await request(path,method)
 if(result.nodes)result.nodes=result.nodes.map(map)
 if(result.node)result.node=map(result.node)
 return result
},':memory:')
const list=async()=>(await manage(subject,{action:'list'})).devices
let [node]=await list()
assert.equal((await list()).length,1)
const online=process.env.ONLINE==='1'
for(let i=0;node.online!==online&&i<60;i++){await new Promise(r=>setTimeout(r,2000));[node]=await list()}
assert.equal(node.online,online)
await manage(subject,{...node,action:'note',value:'设备备注'})
;[node]=await list()
assert.equal(node.note,'设备备注')
await manage(subject,{...node,action:'rename',value:'lab-renamed'})
;[node]=await list()
assert.equal(node.name,'lab-renamed')
if(!online)await manage(subject,{...node,action:'expire',value:node.name})
;[node]=await list()
assert.equal(node.online,online)
if(online)await assert.rejects(manage(subject,{...node,action:'delete',value:node.name}),/online/)
await manage(subject,{...node,action:'delete',value:node.name,allowOnline:online})
assert.equal((await list()).length,0)
assert.equal((await request('node')).nodes[0].user.name,'guest')
console.log('Real Headscale lifecycle OK')

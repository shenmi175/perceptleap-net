// Real isolated Headscale. Synthetic administrator and local Agent reports.
import assert from 'node:assert/strict'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash,randomBytes} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {headscale} from '../server/devices/inventory.mjs'
import {fleet} from '../server/devices/fleet.mjs'
const subject='https://private.test/operator'
const digest=v=>createHash('sha256').update(v).digest('hex')
const controller=headscale(process.env.ORIGIN,readFileSync('/work/api','utf8').trim())
const f=fleet(controller,':memory:',()=>digest(subject))
const list=()=>f(subject,{op:'list'})
const set=async c=>f(subject,{revision:(await list()).revision,...c},()=>{})
async function stage(name){
 writeFileSync('/work/'+name,'ready')
 for(let i=0;i<180;i++){
  if(existsSync('/work/ack-'+name))return
  await wait(500)
 }
 throw Error('stage timeout '+name)
}
const servers=[]
for(const name of ['app','storage','server']){
 const code=randomBytes(24).toString('hex')
 const routes=name==='server'?'18443=target:8080':''
 await f.authorizePair(subject,{name,routes,ticket:digest(code),until:Date.now()+180000})
 const {key,token}=await f(null,{op:'claim',name,code,routes})
 writeFileSync('/work/'+name+'.key',key,{mode:0o600})
 await stage('join-'+name)
 const n=(await controller('node')).nodes.find(n=>n.name===name)
 assert.ok(n)
 const id=String(n.id)
 servers.push({id,name,token,kind:routes?'docker':'native',health:routes?['connected']:[]})
}
const report=()=>Promise.all(servers.map(entry=>f(null,{op:'report',...entry})))
await report()
const [a,b,c]=servers.map(s=>s.id)
const link=(from,to,proto,port,remove=false)=>set({op:'serverLink',from,to,port,proto,remove})
await link(a,b,'tcp',18080)
await link(a,b,'udp',18081)
await link(a,c,'tcp',18443)
await assert.rejects(link(c,a,'tcp',18080),/unmapped/)
assert.equal((await list()).serverLinks.length,3)
await stage('oneway')
await report()
await link(a,b,'tcp',18080,true)
await link(b,a,'tcp',18080)
await link(a,c,'tcp',18443,true)
await stage('reverse')
await set({op:'remove',name:'app',value:'app',nodeId:a})
assert.deepEqual((await list()).serverLinks,[])
assert.equal((await controller('policy')).policy.includes('tag:islet-server-app'),false)
await stage('clean')
console.log('Server links removed and read back')

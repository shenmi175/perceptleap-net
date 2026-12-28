// Isolated controller only. The lab supplies a verified synthetic admin.
import assert from 'node:assert/strict'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {headscale,inventory} from '../server/devices/inventory.mjs'
import {fleet} from '../server/devices/fleet.mjs'

const me='https://lab.test/owner',hash=createHash('sha256').update(me).digest('hex')
const controller=headscale(process.env.ORIGIN,readFileSync('/work/api','utf8').trim())
const launch=()=>fleet(controller,'/work/db',()=>hash)
let f=launch()
const list=()=>f(me,{op:'list'})
const run=async(op,values)=>f(me,{op,revision:(await list()).revision,...values},()=>{})
async function setMode(mode){
 const {preview}=await run('previewMode',{mode})
 await run('mode',preview)
 f=launch()
 assert.equal((await list()).peers.mode,mode)
}
async function stage(name){
 writeFileSync('/work/'+name,'ok')
 console.log(name)
 for(let i=0;i<360;i++){
  if(existsSync('/work/ack-'+name))return
  await new Promise(r=>setTimeout(r,250))
 }
 throw Error('stage timeout: '+name)
}
const {devices,mine}=await list()
const id=name=>devices.find(d=>d.name==='lab-'+name).id
const [home,guest,to]=['owner','guest','later'].map(id)
assert.deepEqual(mine.sort(),[home,to].sort())
await run('group',{label:'team',ids:[home]})
const [{id:group}]=(await list()).groups
const tcp={to,proto:'tcp',port:19443,group,ids:[]}
await run('peer',tcp)
await stage('inherited')
await setMode('restricted')
await stage('scoped')
await run('group',{group,label:'team',ids:[guest]})
await run('peer',{to,proto:'udp',port:19443,ids:[home]})
await stage('moved')
await run('ungroup',{group})
await run('peer',{to,proto:'udp',port:19443,ids:[]})
assert.deepEqual(JSON.parse((await controller('policy')).policy).acls,[])
await stage('denied')
await setMode('account')
await stage('restored')
// Mark the disposable target lost after both clients have started sending.
const manage=inventory(controller,':memory:',f.release)
const original=(await manage(me,{action:'list'})).devices.find(n=>n.id===to)
let revoked=false
await manage(me,{action:'lost',id:to,revision:original.revision,value:original.name,localId:home},()=>{revoked=true})
assert(revoked)
assert(!(await list()).devices.some(d=>d.id===to))
await stage('lost')

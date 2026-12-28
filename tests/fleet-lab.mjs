// Isolated Docker network only. The fixture stands in for a signed-in administrator.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createServer} from 'node:https'
import {api} from '../server/devices/http.mjs'
import {pairing} from '../server/devices/pairing.mjs'
import keys from '../desktop/pair-keys.js'
import {fleet} from '../server/devices/fleet.mjs'
import {headscale} from '../server/devices/inventory.mjs'
const origin=process.env.ORIGIN,subject='https://lab.test/owner'
const request=headscale(origin,readFileSync('/work/api','utf8').trim())
const f=fleet(request,':memory:',()=>createHash('sha256').update(subject).digest('hex'))
const pairs=pairing(async()=>({node:{id:1,online:true,machineKey:'lab',user:{provider:'oidc',providerId:subject}}}),':memory:',origin,Date.now,f)
const key=keys.generate()
async function act(op,extra={}){
 const cmd={action:op,proof:keys.proof(key,origin,{op,id:'1',scope:'pair-v1',...extra})}
 if(op==='setPrimary')return pairs.handle(subject,cmd,()=>{})
 const res=await fetch(origin.replace(':8080',':8443')+'/_islet/devices/primary',{
  method:'POST',credentials:'omit',headers:{'x-islet-client':'desktop','content-type':'application/json'},body:JSON.stringify(cmd)})
 const result=await res.json()
 if(!result.ok)throw Error(result.error)
 return result
}
const local=api(origin,{subject:()=> subject,consumeStep:()=>{}},null,null,pairs,null,null,f)
createServer({cert:readFileSync('/work/ca.crt'),key:readFileSync('/work/key')},local.listeners('request')[0]).listen(8443)
async function desktop(command){
 const result=await fetch(origin.replace(':8080',':8443')+'/_islet/devices/v1',{method:'POST',
 headers:{'x-islet-client':'desktop','content-type':'application/json'},body:JSON.stringify({action:'fleet',...command})})
 const data=await result.json()
 if(!data.ok)throw Error(data.error)
 return data
}
const nas=process.env.LAB_NAS==='1'
const name=nas?'nas':'lab'
await act('setPrimary')
const {invite,code}=await act('issue',{single:true})
writeFileSync('/work/invite',code)
for(let i=0;i<90;i++){
 await new Promise(r=>setTimeout(r,500))
 const pending=await act('pending')
 if(!pending.ref)continue
 if(pending.os!=='server'||pending.name!==name)throw Error('wrong role')
 await act('approve',{server:true,single:true,ref:pending.ref})
 break
}
if(nas)await verifyNAS()
else await verifyServer()

async function verifyServer(){
 for(const stage of ['allow','revoke']){
  for(let i=0;i<100;i++){
   await new Promise(r=>setTimeout(r,1000))
   const {servers:[s],devices,revision}=await desktop({op:'list'})
   if(!s?.fresh||!s.native&&s.services.some(x=>x.tcp!=='connected'))continue
   const status=await act('pending',{invite,followServer:true})
   if(status.state!=='online'||status.nodeId!==s.nodeId||status.name!==name)throw Error('pairing status disagrees with fleet')
   const owner=devices.find(d=>d.ips.includes('100.64.0.1'))
   await desktop({op:'grant',proto:'tcp',name,revision,account:s.native&&stage==='allow',ids:!s.native&&stage==='allow'?[owner.id]:[],port:18443})
   if(s.native){
    const mutate=async fields=>desktop({name,nodeId:s.nodeId,revision:(await desktop({op:'list'})).revision,...fields})
    await mutate({op:'grant',proto:'tcp',reverse:true,ids:stage==='allow'?[owner.id]:[],port:18444})
    for(const proto of ["tcp","udp"])await mutate({op:"grant",proto,ids:stage==="allow"?[owner.id]:[],port:45174})
    if(stage==='allow'){
     await mutate({op:'group',label:'lab clients',ids:[owner.id]})
     const {groups:[group]}=await desktop({op:'list'})
     await mutate({op:'rule',proto:'udp',group:group.id,ids:[],port:18443})
     await mutate({op:'rule',proto:'udp',group:group.id,reverse:true,ids:[],port:18444})
     await mutate({op:'note',value:'test'})
     await mutate({op:'rename',value:'lab-new'})
     const {servers:[row]}=await desktop({op:'list'})
     if(row.display!=='lab-new'||row.note!=='test'||!row.services[0].account||!row.outbound.length)throw Error('bad metadata')
    }else{
     const {groups:[group]}=await desktop({op:'list'})
     await mutate({op:'ungroup',group:group.id})
    }
   }
   console.log(stage,'verified')
   break
  }
  if(stage==='allow')while(!await import('node:fs').then(m=>m.existsSync('/work/revoke')))await new Promise(r=>setTimeout(r,300))
 }
 const {servers:[row],revision}=await desktop({op:'list'})
 if(row.native){
  while(!await import('node:fs').then(m=>m.existsSync('/work/remove')))await new Promise(r=>setTimeout(r,300))
  await desktop({op:'remove',name,nodeId:row.nodeId,value:'lab-new',revision})
  if((await desktop({op:'list'})).servers.length)throw Error('server remained')
  console.log('remove verified')
 }
}
async function verifyNAS(){
 const {default:assert}=await import('node:assert/strict')
 const {existsSync}=await import('node:fs')
 const wait=()=>new Promise(r=>setTimeout(r,400))
 async function signal(stage){
  for(let i=0;i<800;i++){
   if(existsSync('/work/'+stage)||stage==='revoke'&&existsSync('/work/signals/revoke'))return
   await wait()
  }
  throw Error('lab timed out waiting for '+stage)
 }
 let server
 for(let i=0;i<150;i++){
   const {servers:[row]}=await desktop({op:'list'})
   if(row?.fresh&&row.services[0]?.tcp==='connected'){server=row;break}
   await wait()
 }
 assert(server?.online&&!server.native)
 assert.equal(server.services[0].port,443)
 assert.equal((await act('pending',{invite,followServer:true})).nodeId,server.nodeId)
 const mutate=async fields=>desktop({name,nodeId:server.nodeId,revision:(await desktop({op:'list'})).revision,...fields})
 const alias=process.env.LAB_DOMAIN==='nas.mesh.example.com'?'':'photos'
 const {id}=await mutate({op:'publish',label:'Photos',to:server.nodeId,proto:'https',path:'/objects/lab',port:443,alias})
 const entries=async()=>f.directory(subject,'1')
 assert.deepEqual((await entries()).items,[])
 console.log('publish verified')
 for(const stage of ['allow','revoke','restore']){
   await signal(stage)
   const enabled=stage!=='revoke'
   await mutate({op:'grant',ids:enabled?['1']:[],port:443,proto:'tcp'})
   const directory=await entries()
   assert.deepEqual(directory.items.map(d=>d.id),enabled?[id]:[])
   if(stage==='allow')writeFileSync('/work/mobile-catalog.json',JSON.stringify(directory))
   console.log(stage,'verified')
 }
 await signal('remove')
 await mutate({op:'remove',value:server.display})
 const state=await desktop({op:'list'})
 assert.equal(state.servers.length,0)
 assert.equal(state.services.length,0)
 assert.equal((await entries()).items.length,0)
 console.log('remove verified')
}

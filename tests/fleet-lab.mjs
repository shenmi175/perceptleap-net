// Isolated Docker network only. The fixture stands in for a signed-in administrator.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createServer} from 'node:https'
import {api} from '../server/devices/http.mjs'
import {fleet} from '../server/devices/fleet.mjs'
import {headscale} from '../server/devices/inventory.mjs'
const origin=process.env.ORIGIN
const request=headscale(origin,readFileSync('/work/api','utf8').trim())
const f=fleet(request,':memory:',()=>createHash('sha256').update('owner').digest('hex'))
const local=api(origin,{subject:()=> 'owner',consumeStep:()=>{}},null,null,null,null,null,f)
createServer({cert:readFileSync('/work/ca.crt'),key:readFileSync('/work/key')},local.listeners('request')[0]).listen(8443)
async function desktop(command){
 const result=await fetch(origin.replace(':8080',':8443')+'/_islet/devices/v1',{method:'POST',
 headers:{'x-islet-client':'desktop','content-type':'application/json'},body:JSON.stringify({action:'fleet',...command})})
 const data=await result.json()
 if(!data.ok)throw Error(data.error)
 return data
}
const name='lab'
const {code}=await desktop({op:'issue',name,routes:'18443=target:8080,19090=target:8080'})
writeFileSync('/work/server/auth.key',code,{mode:0o444})
for(const stage of ['allow','revoke']){
 for(let i=0;i<100;i++){
  await new Promise(r=>setTimeout(r,1000))
  const {servers:[s],devices,revision}=await desktop({op:'list'})
  if(!s.fresh||s.services.some(x=>x.tcp!=='connected'))continue
  const owner=devices.find(d=>d.ips.includes('100.64.0.1'))
  await desktop({op:'grant',name,revision,ids:stage==='allow'?[owner.id]:[],port:18443})
  console.log(stage,'verified')
  break
 }
 if(stage==='allow')while(!await import('node:fs').then(m=>m.existsSync('/work/revoke')))await new Promise(r=>setTimeout(r,300))
}

import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fleet} from '../fleet.mjs'
import {pairing} from '../pairing.mjs'
import keys from '../../../desktop/pair-keys.js'

const origin='https://private.test',admin='https://id.test/app/owner',other=origin+'/other'
const base={action:'accept',src:['autogroup:member'],dst:['autogroup:self:*']}
const service={label:'我的 NAS',to:'2',proto:'https',port:443,path:'/photos/albums/',alias:'photos'}
function home(){
 const nodes=[admin,admin,other].map((sub,i)=>({
   name:'desktop'+i,id:String(i+1),createdAt:'2026-01-01',machineKey:'device'+i,online:true,
   user:{id:sub===admin?'1':'2',name:sub===admin?'me':'other',provider:'oidc',providerId:sub},ipAddresses:['100.64.0.'+(i+1)]
 }))
 let policy={acls:[base]},writes=0
 const controller=async(path,m,b)=>{
   if(path==='policy/check')return {}
   if(path==='policy'){
     if(m==='PUT'){policy=JSON.parse(b.policy);writes++}
     return {policy:JSON.stringify(policy)}
   }
   if(path==='user')return {users:[nodes[0].user,nodes[2].user]}
   if(path==='auth/register')return {node:nodes[1]}
   if(path==='node')return {nodes}
   if(path.startsWith('node/'))return {node:nodes[+path.split('/')[1]-1]}
   if(path==='preauthkey')return {preAuthKey:{key:'use_once'}}
   throw Error(path)
 }
 const fleetApi=fleet(controller,':memory:',()=>createHash('sha256').update(admin).digest('hex'))
 const list=()=>fleetApi(admin,{op:'list'})
 const act=async(op,c={})=>fleetApi(admin,{op,revision:(await list()).revision,...c},()=>{})
 return {nodes,f:fleetApi,list,act,controller,writes:()=>writes}
}
test('metadata alone never authorizes a listener, discovery is filtered by live source and policy',async()=>{
 const {nodes,f,list,act,writes}=home()
 await assert.rejects(f(other,{op:'publish',...service},()=>{}),/fleetAdmin/)
 await assert.rejects(f(admin,{op:'publish',...service},()=>{throw Error('reauth')}),/reauth/)
 const {id}=await act('publish',service)
 assert.equal(writes(),0)
 assert.equal((await f.directory(admin,'1')).items[0].id,id)
 assert.deepEqual((await f.directory(other,'3')).items,[])
 await assert.rejects(f.directory(admin,'3'),/owner/)
 await assert.rejects(f.directory(other,'3','wrong'),/owner/)
 const {preview}=await act('previewMode',{mode:'restricted'})
 await act('mode',preview)
 assert.deepEqual((await f.directory(admin,'1')).items,[])
 await act('peer',{to:'2',port:443,proto:'udp',ids:['3']})
 assert.deepEqual((await f.directory(other,'3')).items,[])
 await act('peer',{to:'2',port:443,proto:'tcp',ids:['3']})
 const visible=await f.directory(other,'3')
 assert.deepEqual(visible.items,[{...service,id,addresses:nodes[1].ipAddresses}])
 assert(!JSON.stringify(visible).includes('machine'))
 nodes[2].online=false
 await assert.rejects(f.directory(other,'3'),/owner/)
 nodes[2].online=true
 nodes[1].expiry='2026-01-02'
 assert.deepEqual((await f.directory(other,'3')).items,[])
 nodes[1].expiry=null
 await f.release(admin,'2',async()=>{})
 assert.deepEqual((await list()).services,[])
})
test('no arbitrary host, tracking parameters, credentials, hidden characters or reassigned machines',async()=>{
 const {f,act,list,nodes,writes}=home()
 for(const patch of [
  {label:'x\nsecret'},{label:'\u202e'},{proto:'file'},{to:'0'},{port:'443'},{port:65536},
  {alias:'private.tld'},{alias:'desktop0'},{alias:'_srv'},{alias:'foo@host'},{path:'//host'},
  {path:'/#[token]'},{path:'/x?key'},{path:'/../test'},{path:'/%2e%2e'},{path:'/\\test'},
  {path:'/a//b'},{path:'https://public.test'},{proto:'tcp'},{proto:'http',path:'/'}
 ])await assert.rejects(act('publish',{...service,...patch}),/invalid|duplicate|stale/)
 const {id}=await act('publish',service)
 await assert.rejects(act('publish',service),/duplicate/)
 const before=await list()
 await act('publish',{...service,id,label:'Photos'})
 await assert.rejects(act('unpublish',{id,to:'2',revision:before.revision}),/stale/)
 nodes[1].machineKey='different'
 assert.equal((await list()).services[0].stale,true)
 assert.deepEqual((await f.directory(admin,'1')).items,[])
 await assert.rejects(act('publish',{id,...service}),/stale/)
 await act('unpublish',{id,to:'2'})
 assert.equal(writes(),0)
})
test('Docker exposes only mapped services and inherits current account grants including new devices',async()=>{
 const {f,act,nodes,writes}=home()
 const routes='443=proxy:8443',name='box',code='a'.repeat(48)
 await f.authorizePair(admin,{name,routes,ticket:createHash('sha256').update(code).digest('hex'),until:Date.now()+30000})
 const {token}=await f(null,{op:'claim',code,name,routes})
 nodes.push({id:'4',name,online:true,tags:['tag:islet-server-box'],machineKey:'server',ipAddresses:['100.64.0.4']})
 await f(null,{op:'report',id:'4',name,token,health:['connected']})
 for(const spec of [{...service,port:80},{proto:'udp',label:'udp',port:443}])
  await assert.rejects(act('publish',{...spec,to:'4'}),/unmapped/)
 await act('publish',{...service,to:'4'})
 assert.equal(writes(),1)
 assert.deepEqual((await f.directory(admin,'1')).items,[])
 await act('grant',{proto:'tcp',port:443,name,account:true,ids:[]})
 nodes.push({...nodes[0],id:'5',name:'new',machineKey:'new',ipAddresses:['100.64.0.5']})
 assert.equal((await f.directory(admin,'5')).items.length,1)
 assert.deepEqual((await f.directory(other,'3')).items,[])
 await act('grant',{proto:'tcp',port:443,name,ids:[]})
 assert.deepEqual((await f.directory(admin,'5')).items,[])
})
test('signed catalog readers have no pairing or management scope and are revocable independently',async()=>{
 const {controller,f,act,nodes}=home()
 const p=pairing(controller,':memory:',origin,Date.now,f),master=keys.generate(),guest=keys.generate()
 const command=(op,k,id,custom={})=>({action:op,proof:keys.proof(k,origin,{op,id,scope:'pair-v1',single:true,...custom})})
 await p.handle(admin,command('setPrimary',master,'1'),()=>{})
 const {code,number}=await p.device(command('issue',master,'1'))
 const r=p.guest({...command('reserve',guest,'',{number,directory:'catalog-v1'}),number,code},'local')
 const read=()=>command('directory',guest,'2',{scope:'catalog-v1'})
 await assert.rejects(p.directory(read()),/owner/)
 p.guest({...command('attach',guest,'',{ticket:r.ticket,authId:'hskey-authreq-'+'x'.repeat(24),name:'mobile',os:'android'}),ticket:r.ticket,number:r.number})
 const {ref}=await p.device(command('pending',master,'1'))
 await p.device(command('approve',master,'1',{ref,server:false}))
 await act('publish',{...service,to:'1'})
 const signed=read()
 assert.equal((await p.directory(signed)).items.length,1)
 await assert.rejects(p.directory(signed),/replay/)
 await assert.rejects(p.device(command('issue',guest,'2')),/primary/)
 await assert.rejects(p.directory(command('directory',guest,'1',{scope:'catalog-v1'})),/scope/)
 nodes[1].machineKey='different'
 await assert.rejects(p.directory(read()),/owner/)
 nodes[1].machineKey='device1'
 await p.mutate(admin,{action:'lost',id:'2'},()=>{},revoke=>revoke())
 await assert.rejects(p.directory(read()),/owner/)
})

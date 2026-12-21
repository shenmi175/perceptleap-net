import test from 'node:test'
import assert from 'node:assert/strict'
import {pairing} from '../pairing.mjs'
import keys from '../../../desktop/pair-keys.js'
const origin='https://net.test',subject='https://id.test/me'
const user={id:'9',name:'alice',provider:'oidc',providerId:subject}
function lab(){
 const key=keys.generate(),guest=keys.generate(),id='7',calls=[]
 const n={user,id,online:true,machineKey:'A'}
 let offset=0
 const service=pairing(async(path,method,value)=>{
   if(path==='node/7')return {node:n}
   if(path==='user')return {users:[user]}
   assert.equal(path,'auth/register')
   calls.push(value)
   return {node:{user,id:'8'}}
 },':memory:',origin,()=>Date.now()+offset)
 const command=(op,fields={},k=key)=>({action:op,proof:keys.proof(k,origin,{op,id,...fields})})
 const run=(op,fields,k)=>service.handle(subject,command(op,fields,k),()=>{})
 function reserve({number,code}){
   return service.guest({number,code,action:'reserve',proof:keys.proof(guest,origin,{number,op:'reserve'})})
 }
 function join(inv){
   const {ticket}=reserve(inv)
   const send=(op,k=guest)=>service.guest({action:op,number:inv.number,ticket,proof:keys.proof(k,origin,
     {op,ticket,authId:'hskey-authreq-'+'a'.repeat(24),name:'PC',os:'win32'})})
   const {match}=send('attach')
   return {send,match}
 }
 return {run,service,join,calls,reserve,n,key,command,expire:()=>offset=301000}
}
test('step, ownership, online and machine checks, signed management and replay',async()=>{
 const {run,service,n,command,key}=lab()
 await assert.rejects(service.handle(subject,command('setPrimary'),()=>{throw Error('reauth')}),/reauth/)
 await assert.rejects(service.handle('other',command('setPrimary'),()=>{}),/owner/)
 n.online=false
 await assert.rejects(run('setPrimary'),/owner/)
 n.online=true
 await run('setPrimary')
 assert.equal(await service.canWrite(subject,{}),false)
 const cmd={action:'note',value:'x'}
 const signed={...cmd,proof:command('manage',{command:cmd}).proof}
 assert(await service.canWrite(subject,signed))
 await assert.rejects(service.canWrite(subject,signed),/replay/)
 assert.equal(await service.canWrite(subject,{...signed,value:'y',proof:command('manage',{command:cmd}).proof}),false)
 n.machineKey='B'
 await assert.rejects(run('issue'),/owner/)
 n.machineKey='A'
 const inv=await run('issue')
 await run('setPrimary',{},keys.generate())
 await assert.rejects(run('issue',{},key),/proof/)
 assert.equal((await service.handle(subject,{action:'primaryStatus',id:n.id,pub:keys.publicKey(key)})).primary,false)
})
test('expired, locked and withdrawn claims cannot join',async()=>{
 const {run,join,reserve,calls,expire,service}=lab()
 assert.throws(()=>service.guest({action:'approve'}))
 await run('setPrimary')
 const a=await run('issue')
 for(let i=0;i<5;i++)assert.throws(()=>reserve({...a,code:'invalid'}))
 assert.throws(()=>reserve(a))
 const b=await run('issue'),{send}=join(b)
 assert.throws(()=>reserve(b))
 assert.throws(()=>send('attach'))
 assert.throws(()=>send('poll',keys.generate()))
 send('withdraw')
 assert.throws(()=>send('poll'))
 const c=join(await run('issue'))
 expire()
 assert.throws(()=>c.send('poll'))
 assert.equal(calls.length,0)
})
test('explicit decision, single-use approval and primary revocation',async()=>{
 const {run,join,calls}=lab()
 await run('setPrimary')
 const a=join(await run('issue'))
 await run('reject',await run('pending'))
 assert.equal(a.send('poll').state,'rejected')
 const b=join(await run('issue'))
 const {ref}=await run('pending')
 await assert.rejects(run('approve',{ref,match:'bad'}),/match/)
 const approve=()=>run('approve',{ref,match:b.match})
 await Promise.all([approve(),assert.rejects(approve())])
 assert.equal(b.send('poll').state,'approved')
 assert.equal((await run('pending')).nodeId,'8')
 assert.equal(b.send('poll').nodeId,undefined)
 assert.deepEqual(calls,[{user:'alice',authId:'hskey-authreq-'+'a'.repeat(24)}])
 const c=join(await run('issue'))
 await run('unsetPrimary')
 assert.throws(()=>c.send('poll'))
 await assert.rejects(run('issue'))
})
test('pairing link and manual code parsing',()=>{
 const manual=keys.parsePair({target:'123456789@net.test',code:'abcd-6789'})
 const pin='a'.repeat(64)
 assert.deepEqual(keys.parsePair({target:'isletlink://pair/net.test/123456789/'+pin+'#ABCD6789'}),{...manual,pin})
 assert.throws(()=>keys.parsePair({target:'123456789@net.test/other',code:'ABCD6789'}))
})
test('stale modal cancellation does not affect a newer invitation',async()=>{
 const {run,join}=lab()
 await run('setPrimary')
 const first=await run('issue')
 const second=await run('issue')
 await assert.rejects(run('cancel',{ref:first.invite}))
 await assert.rejects(run('pending',{invite:first.invite}))
 const b=join(second)
 await run('cancel',{ref:second.invite})
 assert.throws(()=>b.send('poll'))
})
test('public pair endpoint cannot run owner commands and management requires login',async t=>{
 const {api}=await import('../http.mjs')
 const {prefix}=await import('../session.mjs')
 const {ensure}=await import('../inventory.mjs')
 const {service}=lab()
 const server=api(origin,{subject(){ensure(false,401,'login')}},null,null,service)
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 t.after(()=>server.close())
 const post=route=>fetch('http://127.0.0.1:'+server.address().port+prefix+route,{method:'POST',
   headers:{'content-type':'application/json','x-islet-client':'desktop'},body:JSON.stringify({action:'setPrimary'})})
 assert.equal((await post('pair')).status,400)
 assert.equal((await post('v1')).status,401)
})
test('signed device pairing survives session loss but cannot administer the account',async()=>{
 const {service,command,n,run,join,calls}=lab()
 const device=(op,fields={})=>service.device(command(op,{scope:'pair-v1',...fields}))
 await assert.rejects(device('primaryStatus'),/primary/)
 await run('setPrimary')
 const proof=command('primaryStatus',{scope:'pair-v1'})
 assert.equal((await service.device(proof)).primary,true)
 await assert.rejects(service.device(proof),/replay/)
 await assert.rejects(service.device(command('issue')),/proof/)
 for(const op of ['setPrimary','unsetPrimary','list','manage','delete','rename','expire','enroll','logout'])
   await assert.rejects(device(op),/scope/)
 await assert.rejects(device('issue',{id:'8'}),/primary/)
 const {match,send}=join(await device('issue'))
 const {ref}=await device('pending')
 n.online=false
 await assert.rejects(device('approve',{ref,match}),/owner/)
 n.online=true
 n.machineKey='changed'
 await assert.rejects(device('approve',{ref,match}),/owner/)
 n.machineKey='A'
 await device('approve',{ref,match})
 assert.equal(send('poll').state,'approved')
 assert.equal(calls.length,1)
 await run('unsetPrimary')
 await assert.rejects(device('issue'),/primary/)
})

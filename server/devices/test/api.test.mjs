import test from 'node:test'
import assert from 'node:assert/strict'
import {inventory,headscale} from '../inventory.mjs'
import {api} from '../http.mjs'
import {sessions,prefix} from '../session.mjs'
import * as oidc from 'openid-client'
import {generateKeyPairSync,sign} from 'node:crypto'
const origin='https://network.test',issuer='https://auth.test/app/',subject=issuer+'me'
const sample={id:'8',name:'one',user:{id:1,provider:'oidc',providerId:subject},machineKey:'PRIVATE',createdAt:'today',ipAddresses:['100.64.0.2']}
function fake(){
 const first={...sample}
 const all=[first,{...sample,id:'9',user:{...sample.user,providerId:issuer+'other'}},{...sample,id:'11',tags:['tag:islet-storage']},{...sample,id:'12',user:{id:6}}]
 const state={first,all,policy:'{}',calls:[]}
 state.manage=inventory(async(path,method)=>{
   if(path==='node')return {nodes:all}
   if(path==='policy')return {policy:state.policy}
   if(!method)return {node:state.changed||first}
   state.calls.push([path,method])
   return {}
 },':memory:')
 return state
}
async function target(f){
 const {devices}=await f.manage(subject,{action:'list'})
 assert.equal(devices.length,1)
 assert.ok(!JSON.stringify(devices).includes('PRIVATE'))
 return devices[0]
}
test('only own personal nodes, no client-provided user or role',async()=>{
 const f=fake(),row=await target(f)
 for(const id of ['9','11','12','99','../8'])await assert.rejects(f.manage(subject,{...row,id,action:'delete',value:'one',userId:1}))
 assert.deepEqual(f.calls,[])
})
test('notes sync and reject stale concurrent writes',async()=>{
 const f=fake(),row=await target(f)
 const results=await Promise.allSettled(['中文备注','stale'].map(value=>f.manage(subject,{...row,action:'note',value})))
 assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected'])
 assert.equal((await target(f)).note,'中文备注')
})
test('stale identity, unsafe names, unconfirmed online deletion and address grants blocked',async()=>{
 const f=fake(),row=await target(f)
 for(const value of ['-bad','foo.bar','x/y','中文'])await assert.rejects(f.manage(subject,{...row,action:'rename',value}))
 const del={...row,action:'delete',value:'one'}
 f.first.online=true
 await assert.rejects(f.manage(subject,del),/online/)
 await f.manage(subject,{...del,allowOnline:true})
 assert.deepEqual(f.calls.splice(0),[['node/8','DELETE']])
 f.first.online=false;f.policy='100.64.0.2'
 await assert.rejects(f.manage(subject,del),/referenced/)
 f.policy='{}';f.changed={...sample,machineKey:'changed'}
 await assert.rejects(f.manage(subject,del),/stale/)
 assert.deepEqual(f.calls,[])
 f.changed=null
 for(const action of ['rename','expire','delete'])await f.manage(subject,{...row,action,value:action==='rename'?'new':'one'})
 assert.deepEqual(f.calls,[['node/8/rename/new','POST'],['node/8/expire','POST'],['node/8','DELETE']])
})
test('internal API requires header, refuses browser origin, ignores supplied identity',async t=>{
 const f=fake(),server=api(origin,{subject:()=>subject},f.manage)
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>server.close())
 const post=headers=>fetch('http://127.0.0.1:'+server.address().port+prefix+'v1',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({action:'list',subject:'other'})})
 const hdr={'x-islet-client':'desktop'}
 assert.equal((await post({})).status,403)
 assert.equal((await post({...hdr,origin})).status,403)
 assert.deepEqual((await (await post(hdr)).json()).devices.map(n=>n.id),['8'])
})
test('signed OIDC callback requires nonce/state, allowed group and single-use flow cookie',async()=>{
 const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048})
 const b64=o=>Buffer.from(JSON.stringify(o)).toString('base64url')
 let nonce,group='net-users'
 const cfg=new oidc.Configuration({issuer,authorization_endpoint:issuer+'auth',token_endpoint:issuer+'token',jwks_uri:issuer+'keys'},'test','secret')
 cfg[oidc.customFetch]=async u=>{
   if(String(u).endsWith('/keys'))return Response.json({keys:[{...publicKey.export({format:'jwk'}),alg:'RS256',kid:'1'}]})
   const now=Math.floor(Date.now()/1000)
   const input=b64({alg:'RS256',kid:'1'})+'.'+b64({iss:issuer,sub:'me',aud:'test',groups:[group],auth_time:now-age,iat:now,exp:now+300,nonce})
   return Response.json({access_token:'test',token_type:'Bearer',id_token:input+'.'+sign('RSA-SHA256',Buffer.from(input),privateKey).toString('base64url')})
 }
 let boundary=0
 const auth=sessions({origin,issuer,group:'net-users',cutoff:who=>who===subject?boundary:0},async()=>cfg)
 const res={writeHead(status,headers){this.headers=headers},end(){}}
 let age=0
 async function flow(silent=false,step=false){
   await auth.login({},res,silent,step)
   const params=new URL(res.headers.location).searchParams
   assert.equal(params.get('max_age'),step?'0':null)
   assert.equal(params.get('prompt'),step?'login':silent?'none':null)
   nonce=params.get('nonce')
   const url=new URL(origin+prefix+'callback?code=test&state='+params.get('state'))
   const req={headers:{cookie:res.headers['set-cookie'].split(';')[0]}}
   return ()=>auth.callback(req,res,url)
 }
 const done=await flow(true)
 await done()
 assert.doesNotMatch(res.headers['set-cookie'][0],/Max-Age/)
 const req={headers:{cookie:res.headers['set-cookie'][0].split(';')[0]}}
 assert.equal(auth.subject(req),subject)
 await assert.rejects(done(),/login/)
 assert.throws(()=>auth.consumeStep(req),/reauth/)
 age=100
 await assert.rejects((await flow(false,true))(),/reauth/)
 age=0
 await (await flow(false,true))()
 const fresh={headers:{cookie:res.headers['set-cookie'][0].split(';')[0]}}
 auth.consumeStep(fresh)
 assert.throws(()=>auth.consumeStep(fresh),/reauth/)
 auth.revoke(subject,fresh)
 assert.throws(()=>auth.subject(req),/login/)
 assert.equal(auth.subject(fresh),subject)
 const pending=await flow(true)
 boundary=Math.floor(Date.now()/1000)+1
 await pending()
 assert.equal(res.headers.location,prefix+'required')
 boundary=Math.floor(Date.now()/1000)
 age=100
 await (await flow(true))()
 assert.equal(res.headers.location,prefix+'required')
 await (await flow())()
 assert.equal(new URL(res.headers.location).searchParams.get('prompt'),'login')
 age=0
 await (await flow(true))()
 assert.equal(res.headers.location,prefix+'complete')
 const renewed={headers:{cookie:res.headers['set-cookie'][0].split(';')[0]}}
 assert.equal(auth.subject(renewed),subject)
 auth.clear(renewed)
 assert.throws(()=>auth.subject(renewed),/login/)
 boundary=0
 group='other'
 await assert.rejects((await flow())(),/forbidden/)
 group='net-users'
 const invalid=await flow();nonce='wrong'
 await assert.rejects(invalid())
})
test('silent login requires matching state even for non-interactive failures',async()=>{
 const cfg=new oidc.Configuration({issuer,authorization_endpoint:issuer+'auth'},'test','secret')
 const auth=sessions({origin,issuer},async()=>cfg)
 const res={writeHead(status,h){this.h=h},end(){}}
 for(const wrong of [true,false]){
   await auth.login({},res,true)
   const state=new URL(res.h.location).searchParams.get('state')
   const req={headers:{cookie:res.h['set-cookie'].split(';')[0]}}
   const url=new URL(origin+prefix+'callback?error=login_required&state='+(wrong?'bad':state))
   if(wrong)await assert.rejects(auth.callback(req,res,url),/login/)
   else{
     await auth.callback(req,res,url)
     assert.equal(res.h.location,prefix+'required')
   }
   assert.throws(()=>auth.subject(req))
   await assert.rejects(auth.callback(req,res,url),/login/)
 }
})

test('first device requires a session and matching online node before domain login',async t=>{
 const {discovery}=await import('../discovery.mjs')
 const {mkdtempSync,rmSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const dir=mkdtempSync(join(tmpdir(),'islet-sign-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 const site=discovery(origin,issuer,dir)
 let valid=false
 const auth={subject(){
   if(!valid)throw Error('no session')
   return subject
 }}
 const server=api(origin,auth,async who=>({devices:who===subject?[{id:'4',online:true}]:[]}),site)
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 t.after(()=>server.close())
 const base='http://127.0.0.1:'+server.address().port+prefix
 const active=async()=>JSON.parse((await (await fetch(base+'discovery?nonce='+'a'.repeat(64))).json()).payload).enrolled
 const enroll=id=>fetch(base+'v1',{method:'POST',headers:{'x-islet-client':'desktop','content-type':'application/json'},
   body:JSON.stringify({action:'enroll',id,fingerprint:site.fingerprint})})
 assert.equal(await active(),false)
 assert.equal((await enroll('4')).ok,false)
 valid=true
 assert.equal((await enroll('3')).status,403)
 assert.equal(await active(),false)
 assert.equal((await enroll('4')).status,200)
 assert.equal(await active(),true)
})

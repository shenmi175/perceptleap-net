import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {journal} from '../audit.mjs'
import {fleet} from '../fleet.mjs'
import {pairing} from '../pairing.mjs'
import {api} from '../http.mjs'
import {ensure,inventory} from '../inventory.mjs'
import keys from '../../../desktop/pair-keys.js'

const me='https://auth.test/app/account',other='https://auth.test/app/another',origin='https://site.test'
function node(id,who){
 return {id:String(id),user:{id:who===me?'1':'2',provider:'oidc',providerId:who},name:'device-'+id,
   ipAddresses:['100.64.0.'+id],machineKey:'machine-'+id,online:true}
}
async function setup(t){
 const state={nodes:[node(1,me),node(2,me),node(3,other)],policy:{acls:[]},calls:[],step:false,sessions:0}
 const controller=async(path,method,body)=>{
  if(path==='policy/check')return {}
  if(path==='policy'){
   if(method==='PUT'){
    state.calls.push('put')
    state.policy=JSON.parse(body.policy)
   }
   return {policy:JSON.stringify(state.policy)}
  }
  if(path==='node')return {nodes:state.nodes}
  const [,id,action]=path.split('/')
  const current=state.nodes.find(n=>n.id===id)
  if(!method)return {node:current}
  if(method==='DELETE'){
   state.calls.push('delete')
   state.nodes=state.nodes.filter(n=>n!==current)
  }else if(action==='expire'){
   state.calls.push('expire')
   if(state.fail)throw Error('controller down')
   current.online=false
   current.expiry=new Date().toISOString()
  }else throw Error(path)
  return {}
 }
 const f=fleet(controller,':memory:',()=>createHash('sha256').update(me).digest('hex'))
 const manage=inventory(controller,':memory:',f.release),pairs=pairing(controller,':memory:',origin,Date.now,f)
 const key=keys.generate()
 const signed=(op,id='1',k=key)=>({action:op,proof:keys.proof(k,origin,{op,id,scope:'pair-v1',single:true})})
 await pairs.handle(me,signed('setPrimary'),()=>{})
 const invite=await pairs.device(signed('issue'))
 const auth={subject:()=>state.user||me,consumeStep:()=>{ensure(state.step,403,'reauth');state.step=false},
  revoke:sub=>{assert.equal(sub,me);state.sessions++}}
 const server=api(origin,auth,manage,null,pairs,null,null,f)
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 t.after(()=>server.close())
 const post=async body=>{
   const r=await fetch('http://127.0.0.1:'+server.address().port+'/_islet/devices/v1',{
    method:'POST',headers:{'content-type':'application/json','x-islet-client':'desktop'},body:JSON.stringify(body)})
   return r.json()
 }
 const list=async()=>post({action:'list'})
 const [first,second]=(await list()).devices
 const lost={action:'lost',id:first.id,revision:first.revision,value:first.name,localId:second.id}
 return {state,f,manage,pairs,post,list,lost,signed,invite,second}
}
test('missing primary: only a fresh same-account confirmation can expire, revoke and clean up',async t=>{
 const {state,f,manage,pairs,post,list,lost,signed,invite}=await setup(t)
 await assert.rejects(manage(me,lost),/reauth/)
 assert.equal((await post(lost)).error,'reauth')
 for(const values of [{localId:'1'},{localId:'3'},{id:'3'},{revision:'x'},{value:'other'}]){
  state.step=true
  assert((await post({...lost,...values})).error)
 }
 state.user=other
 state.step=true
 assert((await post(lost)).error)
 state.user=me
 assert.equal(state.sessions,0)
 assert.deepEqual(state.calls,[])
 assert.equal(pairs.primaryId(me),'1')
 const act=async c=>f(me,{revision:(await f(me,{op:'list'})).revision,...c},()=>{})
 await act({op:'group',label:'devices',ids:['1']})
 await act({op:'peer',to:'2',ids:['1'],port:8443,proto:'tcp'})
 await f.authorizePair(me,{name:'pending',routes:'',ticket:'ticket',until:Date.now()+30000})
 state.step=true
 assert.deepEqual(await post(lost),{ok:true})
 assert.deepEqual(state.calls,['put','expire','put','delete'])
 assert.equal(state.sessions,1)
 assert(pairs.cutoff(me)>0)
 assert.equal(pairs.primaryId(me),undefined)
 await assert.rejects(pairs.device(signed('issue')),/primary/)
 assert.throws(()=>pairs.guest({action:'reserve',number:invite.number,code:invite.code},'local'),/code/)
 const v=await f(me,{op:'list'})
 assert.equal(v.groups.length,0)
 assert.equal(v.peers.rules.length,0)
 assert.equal(v.servers.length,0)
 assert.equal((await list()).primaryRequired,true)
 assert.equal(await pairs.canWrite(me,{}),false)
 await pairs.handle(me,signed('setPrimary','2',keys.generate()),()=>{})
 assert.equal((await list()).primaryId,'2')
 assert.equal((await list()).primaryRequired,false)
 const events=await post({action:'events',scope:'site'})
 assert(events.items.some(row=>row.event==='lost'&&row.result==='ok'&&row.node==='1'))
 assert(events.items.some(row=>row.event==='lost'&&row.result==='denied'))
 for(const forbidden of [me,'machine-1','device-1',invite.code,invite.invite,'ticket'])assert(!JSON.stringify(events).includes(forbidden))
 state.user=other
 assert.equal((await post({action:'events',scope:'site'})).error,'fleetAdmin')
 assert((await post({action:'events',scope:'mine'})).items.every(row=>row.mine&&row.result!=='ok'))
})
test('unmanaged references leave a confirmed expired node available for retry, never recycle its IP',async t=>{
 const {state,lost,post}=await setup(t)
 state.policy.acls.push({action:'accept',src:['100.64.0.1'],dst:['tag:manual:443']})
 state.step=true
 assert.equal((await post(lost)).error,'isolated')
 assert.deepEqual(state.calls,['expire'])
 assert.equal(state.nodes[0].online,false)
 assert.equal(state.sessions,1)
 assert((await post({action:'events',scope:'mine'})).items.some(r=>r.event==='lost'&&r.result==='partial'))
 state.policy.acls=[]
 state.step=true
 assert.deepEqual(await post(lost),{ok:true})
})
test('failed expiration never claims isolation or frees the address',async t=>{
 const {state,lost,post,pairs}=await setup(t)
 state.step=state.fail=true
 assert.equal((await post(lost)).error,'unconfirmed')
 assert.deepEqual(state.calls,['expire'])
 assert.equal(pairs.primaryId(me),undefined)
 assert.equal(state.sessions,1)
})
test('journal limits retention, validates scope and paginates without overlaps',async()=>{
 let now=Date.now()
 const log=journal(new DatabaseSync(':memory:'),()=>{},()=>now)
 for(let i=0;i<51;i++)log.record(me,'access','peer',{to:'1',ids:['2'],proto:'tcp',port:443,secret:'unused'})
 const first=await log.list(me,{scope:'site',kind:'access'})
 const next=await log.list(me,{scope:'site',before:first.before})
 assert.equal(first.items.length,50)
 assert.equal(next.items.length,1)
 assert.equal(next.before,null)
 assert.equal(next.items[0].seq,1)
 assert(!JSON.stringify(first).includes('unused'))
 await assert.rejects(log.list(me,{scope:'any'}))
 now+=91*86400000
 assert.deepEqual((await log.list(me,{scope:'mine'})).items,[])
})
test('on-disk audit survives reopening, limits storage and separates personal and site views',async t=>{
 const {mkdtempSync,rmSync}=await import('node:fs')
 const {tmpdir}=await import('node:os')
 const {join}=await import('node:path')
 const folder=mkdtempSync(join(tmpdir(),'islet-audit-'))
 const file=join(folder,'events.db')
 let db=new DatabaseSync(file),now=Date.now()
 t.after(()=>{db.close();rmSync(folder,{recursive:true,force:true})})
 const admin=sub=>ensure(sub===me,403,'forbidden')
 const reopen=()=>{
  db.close()
  db=new DatabaseSync(file)
  return journal(db,admin,()=>now)
 }
 db.exec('PRAGMA journal_mode=WAL')
 let events=journal(db,admin,()=>now)
 db.exec('BEGIN')
 for(let i=0;i<5002;i++)events.record(me,'access','peer',{to:'1',ids:['2'],proto:'tcp',port:443})
 db.exec('COMMIT')
 now+=3600000
 events.record(other,'service','publish',{to:'2',port:443,proto:'https',label:'private-label',path:'/private-path'})
 events=reopen()
 const all=db.prepare('SELECT COUNT(*) AS count, MIN(seq) AS oldest, MAX(seq) AS newest FROM security_events').get()
 assert.deepEqual({...all},{count:5000,oldest:4,newest:5003})
 const mine=await events.list(other,{scope:'mine'})
 assert.equal(mine.items.length,1)
 assert.equal(mine.items[0].mine,true)
 await assert.rejects(events.list(other,{scope:'site'}),/forbidden/)
 const row=(await events.list(me,{scope:'site',kind:'service'})).items[0]
 assert.equal(row.mine,false)
 assert.equal(row.seq,mine.items[0].seq)
 assert.deepEqual(row.detail,{port:443,proto:'https'})
 assert.doesNotMatch(JSON.stringify(row),/private-label|private-path|auth\.test/)
 now+=90*86400000-1800000
 events=reopen()
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM security_events').get().n,1)
 assert.equal((await events.list(me,{scope:'site'})).items[0].seq,5003)
 now+=3600000
 events=reopen()
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM security_events').get().n,0)
})

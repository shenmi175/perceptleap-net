import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fleet} from '../fleet.mjs'

const name='lab-box', subject='https://test.local/admin', tag='tag:islet-server-lab-box', code='a'.repeat(48)
const hash=v=>createHash('sha256').update(v).digest('hex')
const member={id:'1',user:{provider:'oidc',providerId:subject,id:'99'},ipAddresses:['100.64.0.1'],machineKey:'owner'}
const machine={id:'2',machineKey:'original',name,ipAddresses:['100.64.0.2'],online:true,tags:[tag]}

async function site(t,when){
 const dir=mkdtempSync(join(tmpdir(),'islet-retire-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 let db,fail=false
 const s={p:{acls:[]},nodes:[member],deleted:0}
 const controller=async(path,method,body)=>{
  if(path==='node')return {nodes:s.nodes}
  if(path==='policy/check')return {}
  if(path==='policy'){
    if(method==='PUT'){
      s.p=JSON.parse(body.policy)
      if(fail&&when==='release'&&s.p.tagOwners[tag]===undefined)throw Error('controller')
    }
    return {policy:JSON.stringify(s.p)}
  }
  if(path==='preauthkey')return {preAuthKey:{key:'test'}}
  if(path==='node/2'&&method==='DELETE'){
    if(fail&&when==='before')throw Error('controller')
    s.deleted++
    s.nodes.splice(1,1)
    if(fail&&when==='after')throw Error('controller')
    return {}
  }
  throw Error('unexpected '+path)
 }
 const boot=()=>{db=fleet(controller,join(dir,'state.db'),()=>hash(subject))}
 boot()
 const list=()=>db(subject,{op:'list'})
 const act=async(op,extra={})=>db(subject,{op,name,nodeId:'2',revision:(await list()).revision,...extra},()=>{})
 await db.authorizePair(subject,{name,ticket:hash(code),until:Date.now()+30000,routes:''})
 const {token}=await db(null,{op:'claim',name,code,routes:''})
 s.nodes.push({...machine})
 const report=()=>db(null,{name,op:'report',token,kind:'native',health:[],id:'2'})
 await report()
 await act('publish',{to:'2',label:'Private',proto:'https',port:443})
 await act('grant',{port:443,proto:'tcp',ids:['1']})
 const remove=()=>act('remove',{value:name})
 fail=true
 await assert.rejects(remove(),/retiring/)
 assert.deepEqual(s.p.acls,[])
 fail=false
 boot()
 const {servers,services}=await list()
 assert(servers[0].removing&&servers[0].locked&&!servers[0].nodeId&&servers[0].retireId==='2')
 assert(services[0].stale)
 await assert.rejects(report(),/retiring/)
 await assert.rejects(act('grant',{port:443,ids:['1']}),/retiring/)
 assert((await db.audit.list(subject,{scope:'mine'})).items.some(e=>e.event==='remove'&&e.result==='partial'))
 return {list,s,remove}
}
test('server cleanup resumes after restart before and after DELETE or a lost tag-policy response',async t=>{
 for(const when of ['before','after','release']){
   const {s,remove,list}=await site(t,when)
   await remove()
   assert.equal(s.deleted,1)
   assert.deepEqual((await list()).servers,[])
   assert.deepEqual((await list()).services,[])
   assert(!Object.hasOwn(s.p.tagOwners,tag))
 }
})
test('a pending removal cannot delete a different machine or erase a new reference',async t=>{
 const {s,remove}=await site(t,'before')
 s.nodes[1].machineKey='replacement'
 await assert.rejects(remove(),/stale/)
 s.nodes[1].machineKey='original'
 s.p.acls.push({action:'accept',src:['100.64.0.1'],dst:[tag+':443'],proto:'tcp'})
 await assert.rejects(remove(),/referenced/)
 assert.equal(s.deleted,0)
})

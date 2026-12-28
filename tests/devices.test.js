const {test}=require('node:test')
const assert=require('node:assert/strict')
const {management}=require('../desktop/devices/client')

test('only matching devices, including stopped peers, can issue writes and destructive operations require confirmation',async()=>{
 let current='1',agree=false,state='Running'
 const writes=[]
 const devices=['1','2'].map(id=>({id,revision:'v1',name:'pc'+id}))
 const net={status:async()=>({self:{nodeId:current},state}),invalidate(){}}
 const m=management({},null,net,async()=>agree,async(_,c)=>{
   if(c.action==='list')return {devices}
   writes.push(c);return {ok:true}
 })
 const remove={action:'delete',id:'2',value:'pc2',revision:'v1'}
 assert((await m.handle({action:'list'})).devices[0].current)
 assert((await m.handle(remove)).cancel)
 agree=true
 assert((await m.handle({...remove,revision:'old'})).error)
 assert((await m.handle({...remove,id:'1'})).error)
 current='3'
 assert((await m.handle(remove)).error)
 current='1';state='Stopped'
 assert((await m.handle(remove)).ok)
 state='Running'
 assert((await m.handle(remove)).ok)
 assert.deepEqual(writes,Array(2).fill({...remove,allowOnline:true}))
})

test('expired management session uses existing SSO once without repeating a write',async()=>{
 let renewals=0,requests=0
 const identity={renew:async()=>{renewals++;return true}}
 const net={status:async()=>({state:'Running',self:{nodeId:'1'}})}
 const m=management({},identity,net,null,async()=>++requests===1?{login:true}:{devices:[{id:'1'}]})
 assert.equal((await m.handle({action:'list'})).writable,true)
 assert.equal(renewals,1)
 assert.equal(requests,2)
})
test('a fresh login on another device is required for loss and is never replayed',async()=>{
 let agreed=false,stale=false,done=false
 const writes=[],fresh={}
 const net={status:async()=>({state:'Running',siteId:done&&stale?'switched':'site',self:{nodeId:'1'}}),invalidate(){}}
 const m=management({}, {stepUp:async()=>{done=true;return fresh}},net,async()=>agreed,async(partition,c)=>{
   if(c.action==='list')return {devices:[{id:'1',name:'self',revision:'a'},{id:'2',name:'lost-pc',revision:'b'}],recovery:true,primaryId:'2'}
   assert.equal(partition,fresh)
   writes.push(c)
   return {ok:true}
 })
 const item={action:'lost',id:'2',value:'lost-pc',revision:'b'}
 assert((await m.handle(item)).cancel)
 assert.equal(done,false)
 agreed=true
 for(const bad of [{id:'1',value:'self',revision:'a'},{value:'changed'},{revision:'old'}])
   assert.ok((await m.handle({...item,...bad})).error)
 assert.equal(done,false)
 stale=true
 assert.ok((await m.handle(item)).error)
 assert.equal(writes.length,0)
 stale=done=false
 assert.equal((await m.handle(item)).ok,true)
 assert.deepEqual(writes,[{...item,localId:'1'}])
})

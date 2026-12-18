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

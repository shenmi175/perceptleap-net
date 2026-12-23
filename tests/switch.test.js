const {test}=require('node:test')
const assert=require('node:assert/strict')
const {runtime}=require('../desktop/background/runtime')

test('late polls cannot restore the state before a disconnect or reconnect',async t=>{
 const running={state:'Running'},stopped={state:'Stopped'}
 let begin,finish,old=running,actual=running
 const started=new Promise(r=>begin=r),blocked=new Promise(r=>finish=r)
 const log=[]
 const agent={read:async()=>{begin();await blocked;return old},wake(){},view:()=>({}),close(){}}
 const session=runtime({agent,visible:()=>true,p:{},net:{status:async()=>actual},emit:s=>log.push(s.state)})
 t.after(()=>session.stop())
 session.accept(actual)
 session.start()
 await started
 session.transition(true)
 actual=stopped
 session.transition(false)
 finish()
 const sample=async()=>{
   const n=log.length
   for(let i=0;i<100&&log.length===n;i++)await new Promise(r=>setTimeout(r,25))
 }
 await sample()
 assert.deepEqual(log,['Stopped'])
 session.wake()
 await sample()
 assert.deepEqual(log,['Stopped','Stopped'])
 old=stopped
 session.transition(true)
 actual=running
 session.transition(false)
 await sample()
 assert.deepEqual(log,['Stopped','Stopped','Running'])
})

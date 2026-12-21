const test=require('node:test')
const assert=require('node:assert/strict')
const {deadline,rotationHealth}=require('../desktop/lifetime')
const {recovery}=require('../desktop/recovery')
const {server,project}=require('../desktop/engine')
const day=86400000,now=Date.now()
test('countdown uses remaining whole units, never shows zero days before expiry',()=>{
 for(const [delta,text] of [[31*day,'剩余 31 天'],[day,'剩余 1 天'],[day-1,'剩余 23 小时'],[60000,'剩余 1 分钟'],[5000,'不足 1 分钟'],[0,'已到期'],[-1,'已到期']])
   assert.equal(deadline(now+delta,now).text,text)
 for(const missing of ['0001-01-01T00:00:00Z',null,undefined,NaN,0])assert.equal(deadline(missing),null)
 const r={state:'healthy',checkedAt:now/1000}
 assert.match(rotationHealth(r,now),/自动轮换/)
 assert.match(rotationHealth(r,now+3*day),/48 小时/)
 assert.match(rotationHealth({...r,state:'failed'},now),/检查失败/)
})
test('local loss suppresses obsolete online status and year-one timestamps',()=>{
 const s=project({BackendState:'Running',Self:{UserID:1,Online:false},Peer:{a:{ID:'7',UserID:1,Online:true,LastSeen:'0001-01-01T00:00:00Z',KeyExpiry:new Date(now).toISOString()}}},{ControlURL:server})
 assert.equal(s.peers[0].online,null)
 assert.equal(s.peers[0].seen,0)
 assert.equal(s.peers[0].expiry,now)
})
test('recovery waits, backs off, rechecks identity and never overrides manual stop',async()=>{
 let t=100,binds=0,available=true
 const s={siteId:'a',state:'Running',wantRunning:true,self:{nodeId:'7',online:false}}
 let current=s
 const monitor=recovery({status:async()=>current,invalidate(){},async rebind(){binds++}},{clock:()=>t,available:()=>available})
 await monitor.observe(s)
 t+=8000
 await monitor.observe(s)
 t+=12000
 await monitor.observe(s)
 assert.equal(binds,1)
 t+=4000
 current={...s,state:'Stopped',wantRunning:false}
 await monitor.observe(s)
 await monitor.observe(current)
 t+=400000
 await monitor.observe(current)
 assert.equal(binds,1)
 current=s
 await monitor.observe(s)
 t+=12000;available=false
 await monitor.observe(s)
 assert.equal(binds,1)
 available=true
 current={...s,siteId:'different'}
 await monitor.observe(s)
 assert.equal(binds,1)
 monitor.stop()
})

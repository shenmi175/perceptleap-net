const test=require('node:test')
const assert=require('node:assert/strict')
const {pathEvents,groupedEvents,annotatePaths}=require('../desktop/overview/events')
test('ignore old idle cycles without hiding real transitions',()=>{
 const old=['直连','路径待确认','直连','路径待确认','中继','路径待确认','中继','直连'].map((v,at)=>({at,event:'节点 abcd1234 · '+v}))
 const events=pathEvents(old.reverse())
 assert.deepEqual(events.map(r=>r.event),['节点 abcd1234 · 中继 → 直连','节点 abcd1234 · 直连 → 中继'])
 assert.equal(old.length,8)
})
test('group per device and within five minutes, preserving raw data',()=>{
 const rows=[1,100,200,400000].map(at=>({at,event:'节点 a · 无应答'}))
 rows.push({at:150,event:'节点 b · 无应答'})
 assert.deepEqual(groupedEvents(rows).map(r=>r.count),[1,3,1])
 assert.equal(rows[0].event,'节点 a · 无应答')
})
test('idle last evidence never counts as an active direct link',()=>{
 const s={state:'Running',peers:[{nodeId:'1',ip:'100.64.0.2',online:true,idle:true,path:'unknown'}]}
 const m={lastPaths:{1:{ip:'100.64.0.2',path:'direct'}}}
 annotatePaths(s,m)
 assert.equal(s.peers[0].route,'空闲 · 上次直连')
 assert.equal(s.peers[0].path,'unknown')
 s.peers[0].ip='100.64.0.3'
 annotatePaths(s,m)
 assert.equal(s.peers[0].route,'空闲')
})

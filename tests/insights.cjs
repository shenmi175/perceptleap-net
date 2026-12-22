// Run against the isolated Go lab. No control server, no real network packets.
const {request,policy}=require('../desktop/background/agent')
const {defaults}=require('../desktop/background/policy')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const dir=fs.mkdtempSync(path.resolve('.cache/monitor-'))
const socket=path.join(dir,'test-agent.sock')
const sleep=n=>new Promise(resolve=>setTimeout(resolve,n))
const call=(op,params={})=>request({op,...params},socket)
const save=(name,data)=>fs.writeFileSync(path.join(dir,name+'.json'),JSON.stringify(data))
save('prefs',{WantRunning:true,ControlURL:'https://net.example.com'})
save('status',{BackendState:'Running',Self:{ID:'1',Online:true,TailscaleIPs:['100.64.0.1']},
 Peer:{other:{ID:'2',InNetworkMap:true,Online:true,TailscaleIPs:['100.64.0.2']}}})
fs.writeFileSync(path.join(dir,'cli'),'#!/bin/sh\necho "pong from PC in 13ms"\necho sample >> "$ISLET_LAB/count"\n',{mode:0o700})
const service=require('node:child_process').spawn(path.resolve('.cache/test21'),['-test.run=TestLab'],{env:{...process.env,ISLET_LAB:dir},stdio:'inherit'})
;(async()=>{
 for(let i=0;i<100&&!fs.existsSync(socket);i++)await sleep(60)
 for(let i=0;i<60&&!(await call('health')).live;i++)await sleep(100)
 await call('configure',{policy:policy({...defaults,history:true,smart:false})})
 const {meta}=await call('snapshot')
 const context={site:meta.site,owner:meta.owner,overview:'2',historyNode:'2',dashboard:true,manual:true,visible:true}
 const change=call('wait',{after:meta.sequence})
 await call('context',context)
 assert((await change).revision>meta.sequence)
 await sleep(6500)
 await call('context',context)
 await sleep(5500)
 const result=(await call('snapshot')).meta
 const samples=result.samples[0]
 assert.equal(samples.points.length,2)
 const elapsed=samples.points[1].time-samples.points[0].time
 assert(elapsed>=9500&&elapsed<12000)
 assert.equal(samples.quality.ms,13)
 assert.equal(samples.quality.sent,6)
 assert(result.availability.online>0&&result.trends.quality.length)
 await call('context',{...context,manual:false,dashboard:false,visible:false})
 await sleep(11000)
 assert.equal(fs.readFileSync(path.join(dir,'count'),'utf8').trim().split('\n').length,6)
 console.log('Agent notification, two manual rounds, intervals, trend and cancellation OK',elapsed)
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>service.kill('SIGTERM'))

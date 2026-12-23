const {_electron}=require('playwright')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/automation-'))
 const src=path.resolve('desktop')
 fs.cpSync(src,profile,{recursive:true})
 fs.writeFileSync(path.join(profile,'package.json'),JSON.stringify({name:'automation',main:'start.cjs'}))
 fs.writeFileSync(path.join(profile,'start.cjs'),`
   const src=${JSON.stringify(src)}
   const site=require(src+'/site')
   const {dialog}=require('electron')
   globalThis.calls={probe:0,backup:0,popup:0,list:0}
   dialog.showMessageBox=async()=>{calls.popup++;return {response:0}}
   require(src+'/discovery').discover=async()=>({...site,enrolled:true})
   require(src+'/devices/client').management=()=>({handle:async()=>{calls.list++;return {devices:[]}}})
   require(src+'/pairing').pairing=()=>({handle:async()=>({ok:true,primary:true})})

   require(src+'/backup').handle=async input=>{
     if(input.op!=='status'||input.login)throw Error('Unexpected backup operation')
     calls.backup++
     return {ok:true,ready:true,enabled:false,keep:3,used:0,time:'04:30',period:24,points:[]}
   }
   require(src+'/engine').engine=()=>({
     status:async()=>({state:'Running',siteId:require('node:crypto').createHash('sha256').update(site.server).digest('hex').slice(0,24),account:'test',wantRunning:true,
       self:{nodeId:'1',name:'Linux',ip:'100.64.0.1',addresses:[],online:true},shared:[],
       peers:[{nodeId:'2',name:'PC',os:'Windows',ip:'100.64.0.2',addresses:[],online:true,path:'direct',route:'直连'}]}),
     probe:async()=>{calls.probe++;return {received:3,sent:3,ms:17}},
     invalidate(){},close(){}
   })
   require(src+'/main')
 `)
 const server=require('../desktop/site').server
 const root=path.join(profile,'test-agent.sock')
 fs.writeFileSync(profile+'/prefs.json',JSON.stringify({WantRunning:true,ControlURL:server}))
 fs.writeFileSync(profile+'/status.json',JSON.stringify({BackendState:'Running',Self:{ID:'1',Online:true,UserID:1,TailscaleIPs:['100.64.0.1']},
   User:{1:{LoginName:'test'}},Peer:{two:{ID:'2',InNetworkMap:true,HostName:'PC',UserID:1,Online:true,TailscaleIPs:['100.64.0.2']}}}))
 fs.writeFileSync(profile+'/cli','#!/bin/sh\necho "pong from PC in 17ms"\necho count >> "$ISLET_LAB/probes"\n',{mode:0o700})
 const service=require('node:child_process').spawn(path.resolve('.cache/test20'),['-test.run=TestLab'],{env:{...process.env,ISLET_LAB:profile},stdio:'inherit'})
 try{
 for(let i=0;i<100&&!fs.existsSync(root);i++)await new Promise(r=>setTimeout(r,50))
 assert(fs.existsSync(root))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),args:['--no-sandbox','--autostart','--user-data-dir='+profile,profile],
   env:{...process.env,PLNET_TEST_SOCKET:profile+'/unused.sock'}})
 try{
   const p=await app.firstWindow()
   const errors=[]
   p.on('pageerror',e=>errors.push(e.message))
   p.setDefaultTimeout(11000)
   await p.waitForSelector('#state.online',{state:'attached'})
   const visible=()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible())
   assert.equal(await visible(),false)
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show())
   await p.click('.pin')
   await p.click('[data-page=settings]')
   await p.click('[data-section=automation]')
   assert.equal(await p.isChecked('#smart'),false)
   assert.equal(await p.isVisible('#targets'),false)
   assert.equal((await app.evaluate(()=>calls)).probe,0)
   await p.click('#history')
   await p.click('#smart')
   await p.waitForSelector('#targets')
   await p.selectOption('#retention','6')
   await p.waitForFunction(()=>!document.getElementById('retention').disabled)
   await p.screenshot({path:profile+'/automation.png'})
   await p.click('[data-section=servers]')
   await p.waitForSelector('#backupPanel [name=save]')
   assert.equal((await app.evaluate(()=>calls)).backup,1)
   await p.click('[data-section=app]')
   assert.equal(await p.isChecked('#autoCheck'),false)
   await p.click('#autoCheck')
   await p.click('#autoDownload')
   await p.click('#scheduledInstall')
   await p.selectOption('#installHour','07')
   await p.click('#autoCheck')
   await p.waitForFunction(()=>!document.querySelector('#autoCheck').disabled)
   assert.equal(await p.isChecked('#autoDownload'),true)
   assert.equal(await p.isVisible('#installHour'),false)
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].hide())

   await app.evaluate(({powerMonitor})=>{powerMonitor.emit('suspend');powerMonitor.emit('resume')})
   await p.waitForTimeout(3000)
   assert.equal(await visible(),false)
   const result=await app.evaluate(()=>calls)
   assert.equal(result.popup,0)
   assert.equal(result.probe,0)
   assert(fs.existsSync(profile+'/probes'))
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show())
   await p.click('[data-page=overview]')
   await p.waitForSelector('#qualityLatency:text("17 ms")')
   await p.selectOption("#qualityTarget","2")
   await p.waitForSelector('#qualityHistory:text("17 ms")')
   await p.click('[data-page=settings]')
   await p.click('[data-section=automation]')
   await p.click('#history')
   await p.waitForFunction(()=>!document.querySelector('#history').disabled)
   assert(!fs.existsSync(path.join(profile,'network-history.json')))
   await p.waitForFunction(()=>document.querySelector('#diskMeter').hasAttribute('value'))
   assert(await p.isVisible('#eraseHistory'))
   await p.click('#diskBreakdown summary')
   await p.waitForSelector('#diskItems span:text("流量与索引")')
   await p.click('#diskBreakdown summary')
   await p.click('#eraseHistory')
   await p.waitForFunction(()=>document.querySelector('#eraseHistory').disabled===false)
   await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1})})
   await p.click('#eraseHistory')
   await p.waitForSelector('#toast:text("已清除本机监测历史")')
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(800,580))
   for(const zoom of [1,1.25,1.5]){
     await app.evaluate(({BrowserWindow},v)=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(v),zoom)
     await p.waitForTimeout(200)
     assert.equal(await p.evaluate(()=>document.querySelector('.settings-body').scrollWidth-document.querySelector('.settings-body').clientWidth),0)
   }
   assert.deepEqual(errors,[])
   console.log('Automatic maintenance and silent launch OK',profile)
 }finally{await app.close()}
 const {request}=require('../desktop/background/agent')
 const before=await request({op:'health'},root)
 await new Promise(r=>setTimeout(r,5500))
 const after=await request({op:'health'},root)
 assert(after.sampleAt>before.sampleAt&&after.live)
 }finally{service.kill('SIGTERM')}
})().catch(e=>{console.error(e);process.exitCode=1})

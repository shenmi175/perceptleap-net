const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/overview-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false,theme:'dark'}))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow()
   p.setDefaultTimeout(9000)
   await p.waitForSelector('#version:not(:empty)',{state:'attached'})
   const errors=[]
   p.on('pageerror',error=>errors.push(error.message))
   await app.evaluate(({ipcMain,BrowserWindow})=>{
     const nodes=['studio','workstation','old-desktop','NAS'].map((name,i)=>({nodeId:String(i+1),name,
       os:i===1?'Windows':'Linux',dns:name+'.mesh.example.com',ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],
       path:i===1?'direct':i===3?'relay':'unknown',region:i===3?'SIN':'',route:i===1?'直连':i===3?'中继 · SIN':'',
       online:i!==2,seen:1700000000000}))
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(e,op,c)=>{
       if(op==='context'){
         if(c.manual){
           const n=nodes.find(n=>n.nodeId===c.overview)
           if(globalThis.changeRoute){n.route='直连';n.path='direct'}
           if(globalThis.dropPeer)n.online=false
           const now=Date.now()
           const points=[now-10000,now].map(time=>({time,sent:3,received:2,ms:15,ip:n.ip,route:n.route}))
           const automation={agent:'0.21.0',historyTarget:c.historyNode,target:n.nodeId,manual:true,sampleAt:now,health:'connected',
             retention:24,availability:{start:now-86400000,end:now,observed:60000,online:60000,intervals:[{Start:now-60000,End:now,Online:true}]},
             trends:{traffic:[[now-3600000,1000,24000]],quality:points,since:now-86400000},
             samples:n.online?[{id:n.nodeId,points,quality:{sent:6,received:4,ms:15,loss:33,time:now}}]:[]}
           setTimeout(()=>BrowserWindow.getAllWindows()[0].webContents.send('snapshot',{account:'demo',siteId:'site',magicDNS:true,dnsEnabled:true,state:'Running',
             self:nodes[0],peers:nodes.slice(1,3),shared:[{...nodes[3],role:'storage'}],automation}),80)
         }
         return {ok:true}
       }
       if(op==='status'&&globalThis.renamed)nodes[3].name='NAS-updated'
       if(op==='status')return {account:'demo',siteId:'site',magicDNS:true,dnsEnabled:true,state:globalThis.stopped?'Stopped':'Running',
         self:nodes[0],peers:globalThis.many?Array.from({length:14},(_,i)=>({...nodes[1],nodeId:'id'+i,name:'long-name-of-workstation-number-'+i})):nodes.slice(1,3),shared:[{...nodes[3],role:'storage'}],traffic:[{id:'2',rx:12,tx:8}]}
       if(op==='testService')return {code:c.port===443?'connected':'refused'}
       if(op==='testConnection'){
         if(globalThis.timeout)return {ms:null,sent:3,received:0}
         if(globalThis.changeRoute){nodes[3].route='直连';nodes[3].path='direct'}
         if(globalThis.dropPeer)nodes[3].online=false
         return {ms:15,sent:3,received:2}
       }
       if(op==='setting')return {ok:true}
       if(op==='devices')return {login:true}
       throw Error(op)
     })
   })
   await p.click('[data-page=overview]')
   await p.waitForSelector('#branches .destination')
   assert.equal(await p.locator('#metrics strong').allTextContents().then(a=>a.join(',')),'2,1,1,1')
   await p.evaluate(()=>{
     const now=Date.now(),clock=Date.now
     let rx=0,tx=0
     try{
       for(let i=0;i<=15;i++){
         Date.now=()=>now-(15-i)*4000
         rx+=1000000*((i*13)%11)
         tx+=400000*((i*11)%7)
         overview.sample(data,[{id:'2',rx,tx}])
       }
       overview.draw()
     }finally{Date.now=clock}
   })
   await p.screenshot({path:profile+'/dark.png'})
   await p.click('[data-minutes="5"]')
   await p.focus('#plot')
   await p.keyboard.press('ArrowLeft')
   assert(await p.locator('#reading').isVisible())
   await p.click('#metrics [data-kind=relay]')
   assert.equal(await p.locator('.branch').count(),1)
   await p.click('.probe-cell button')
   await p.waitForSelector('.probe-cell :text("15 ms")')
   await p.selectOption('#qualityTarget','4')
   await p.click('#monitor')
   await p.waitForSelector('#qualityLoss:text("33%")')
   assert.equal(await p.textContent('#qualityLatency'),'15 ms')
   assert.equal(await p.textContent('#qualityPath'),'中继 · SIN')
   await p.waitForFunction(()=>document.querySelectorAll('#qualityBars span').length===2,null,{timeout:14000})
   await p.screenshot({path:profile+'/quality.png'})
   await p.focus('#latencyPlot')
   await p.keyboard.press('ArrowLeft')
   assert.match(await p.innerText('#crosshair'),/丢包 33%/)
   await p.click('[data-minutes="1440"]')
   assert.equal(await p.locator('[data-minutes="1440"]').getAttribute('aria-pressed'),'true')
   await p.waitForSelector('#qualityBars span')
   await p.click('#layoutToggle')
   await p.waitForSelector('#branches.map')
   await p.waitForSelector('#availability')
   await p.click('#layoutToggle')
   await p.click('.destination')
   await p.waitForSelector('#info h2:text("NAS")')
   await p.waitForSelector('#peerReach:text("可达")')
   if(!await p.isVisible('#servicePort'))await p.click('#networkChecks summary');await p.fill('#servicePort','443')
   await p.click('#checkService')
   await p.waitForSelector('#serviceResult:text("连接成功")')
   await p.screenshot({path:profile+'/reach.png'})
   if(!await p.isVisible('#servicePort'))await p.click('#networkChecks summary');await p.fill('#servicePort','9876')
   await p.evaluate(()=>{document.querySelector('#autoRefresh').checked=true})
   await app.evaluate(({BrowserWindow})=>{
     globalThis.renamed=true
     BrowserWindow.getAllWindows()[0].webContents.send('network-changed')
   })
   await p.waitForSelector('#info h2:text("NAS-updated")',{timeout:2200})
   assert.equal(await p.inputValue('#servicePort'),'9876')
   assert(await p.locator('#servicePort').evaluate(e=>document.activeElement===e))
   await p.evaluate(()=>{document.querySelector('#autoRefresh').checked=false})
   assert(!(await p.textContent('#serviceResult')).includes('连接成功'))
   await p.click('#checkService')
   await p.waitForSelector('#serviceResult:text("连接被拒绝")')
   await app.evaluate(()=>{globalThis.timeout=true})
   await p.click('#checkPeer')
   await p.waitForSelector('#peerReach:text("无应答")')
   await p.waitForSelector('.peer[data-id="4"] .badge:text("在线")')
   await app.evaluate(()=>{globalThis.timeout=false})
   await p.click('[data-page=settings]')
   await p.click('[data-section=general]')
   await p.selectOption('#theme','light')
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='light')
   await p.setViewportSize({width:800,height:580})
   await p.click('[data-page=overview]')
   assert(await p.isHidden('#qualityStats'))
   await p.selectOption('#qualityTarget','4')
   await app.evaluate(()=>{globalThis.changeRoute=true})
   await p.click('#monitor')
   await p.waitForSelector('#qualityBars span')
   await p.waitForSelector('#qualityPath:text("直连")')
   assert(await p.locator('.quality').evaluate(e=>e.scrollWidth<=e.clientWidth))
   await p.click('#monitor')
   await app.evaluate(()=>{globalThis.dropPeer=true})
   await p.click('#monitor')
   await p.waitForFunction(()=>document.querySelector('#qualityStats').hidden&&document.querySelector('#qualityTarget').value!=='4')
   await p.selectOption('#pathFilter','all')
   await p.waitForSelector('.branch')
   await p.screenshot({path:profile+'/light.png'})
   for(const key of ['.appbar','#overview','#branches'])assert(await p.locator(key).evaluate(e=>e.scrollWidth<=e.clientWidth))
   await app.evaluate(()=>{globalThis.many=true})
   await p.click('#overviewRefresh')
   await p.waitForSelector('#pathPages')
   assert.equal(await p.locator('.branch').count(),5)
   await p.click('#nextPath')
   assert.equal(await p.locator('#pathIndex').textContent(),'2 / 3')
   assert(await p.locator('#branches').evaluate(e=>e.scrollWidth<=e.clientWidth))
   await app.evaluate(()=>{globalThis.stopped=true})
   await p.click('#overviewRefresh')
   await p.waitForSelector('#healthBadge:text("已断开")')
   assert.equal(await p.locator('.branch').count(),0)
   assert.deepEqual(errors,[])
   console.log('Overview OK',profile)
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/recovery-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false}))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow()
   p.setDefaultTimeout(9000)
   await p.waitForSelector('#version:not(:empty)',{state:'attached'})
   await app.evaluate(({ipcMain})=>{
     globalThis.commands=[]
     globalThis.snapshot={state:'NoState',peers:[]}
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(_,op,v)=>{
       if(op==='backup'&&v.passive&&v.op==='status')return {denied:true}
       if(op==='fleet'&&v.passive===true&&v.op==='list')return {denied:true}
       globalThis.commands.push(op)
       if(op==='status')return globalThis.snapshot
       if(op==='pair')return {ok:true,primary:true,number:'123456789',rotation:{state:'healthy',checkedAt:Date.now()/1000,expiresAt:Date.now()/1000+86400*65.5}}
       if(op==='devices')return {devices:[{id:'stable',current:true},{id:'pc',name:'Windows',online:true,addresses:['100.64.0.12']}]}
       if(op==='diagnoseDNS')return {code:'conflict',unexpected:['127.0.0.1']}
       return {error:'unexpected action'}
     })
   })
   await p.click('#refresh')
   await p.waitForSelector('#state:text("网络服务启动中")')
   await app.evaluate(()=>{
     const node={name:'test',nodeId:'stable',addresses:['fd00::1'],ip:'fd00::1',dns:'node.mesh.test',online:true}
     globalThis.snapshot={siteId:'test',state:'Running',self:node,peers:[],
       shared:[{...node,name:'NAS',nodeId:'storage',role:'storage',type:'server'}],dnsEnabled:true,magicDNS:true}
   })
   await p.waitForSelector('.peer[data-id=pc] .badge:text("待确认")')
   await app.evaluate(()=>{
     globalThis.snapshot.peers=[{nodeId:'pc',name:'Windows',online:false,ip:'100.64.0.12',addresses:['100.64.0.12']}]
     globalThis.snapshot.self.expiry=Date.now()+86400000*3.5
     globalThis.snapshot.peers[0].expiry=Date.now()+7200000+30000
   })
   await p.click('#refresh')
   assert.equal(await p.locator('#expiryAlerts').count(),0)
   await p.click('[data-page=settings]')
   await p.click('[data-section=identity]')
   await p.waitForSelector('#nodeRemaining:text("剩余 3 天")')
   await p.click('[data-section=servers]')
   await p.waitForSelector('#rotationRemaining:text("剩余 65 天")')
   await p.click('[data-section=identity]')
   assert.equal(await p.isVisible('#backupPanel'),false)
   await p.click('#peerExpiry summary')
   await p.waitForSelector('#peerDeadlines strong:text("剩余 2 小时")')
   await p.setViewportSize({width:800,height:580})
   await p.locator('#peerExpiry summary').scrollIntoViewIfNeeded()
   assert(await p.locator('#identity .expiry').evaluate(e=>e.scrollWidth<=e.clientWidth))
   await p.screenshot({path:profile+'/countdown.png'})
   console.log('Countdown OK',profile)
   await p.click('[data-section=network]')
   await p.waitForSelector('#backgroundStatus:text("Ubuntu")')
   await p.evaluate(()=>{
     windows=true
     document.querySelector('#unattendedRow').hidden=false
     data.events=['TCP 连接成功','收到私网应答','本机在线','系统唤醒'].map((event,i)=>({event,elapsed:(3-i)*1300,at:Date.now()-i*1300}))
     draw()
   })
   await p.waitForSelector('#backgroundStatus:text("Windows")')
   assert(await p.locator('#network').evaluate(e=>e.scrollWidth<=e.clientWidth))
   await p.evaluate(()=>{data.unattended=true;draw()})
   await p.waitForSelector('#backgroundStatus:text("已启用无人值守")')
   await p.click("[data-section=support]")
   await p.selectOption("#eventFilter","all")
   await p.waitForSelector("#events li")
   assert.equal(await p.locator("#events li").count(),4)
   await p.screenshot({path:profile+'/diagnostics.png'})
   await p.evaluate(()=>{windows=false;document.querySelector('#unattendedRow').hidden=true;draw()})
   await p.setViewportSize({width:1040,height:728})
   await p.click('[data-page=home]')
   await p.waitForSelector('.peer[data-id=pc] .badge:text("离线")')
   await p.getByText('本机详情',{exact:true}).click()
   await p.click('#filterButton');await p.selectOption('#scope','mine');await p.keyboard.press('Escape')
   assert.equal(await p.locator('.peer').count(),1)
   await p.click('#filterButton');await p.selectOption('#scope','shared');await p.keyboard.press('Escape')
   await p.click('.peer .rowname')
   assert.match(await p.locator('#info').textContent(),/共享存储/)
   await p.click('#networkChecks summary')
   await p.getByText('检查系统 DNS',{exact:true}).click()
   await p.waitForSelector('text=解析到了非预期地址')
   await app.evaluate(({powerMonitor})=>{
     globalThis.snapshot={state:'Stopped',peers:[]}
     powerMonitor.emit('resume')
   })
   await p.waitForSelector('#state:text("已断开")')
   assert.equal(await p.locator('dialog[open]').count(),0)
   await p.waitForTimeout(2100)
   const actions=await app.evaluate(()=>globalThis.commands)
   assert.ok(actions.every(op=>['status','diagnoseDNS','devices','pair','identitySessions','context'].includes(op)),JSON.stringify([...new Set(actions)]))
   console.log('NoState recovery, DNS conflict and explicit stop on resume OK')
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

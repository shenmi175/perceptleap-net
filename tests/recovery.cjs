const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/recovery-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false}))
 const app=await _electron.launch({executablePath:process.env.ELECTRON,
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
     ipcMain.handle('net',(_,op)=>{
       globalThis.commands.push(op)
       if(op==='status')return globalThis.snapshot
       if(op==='diagnoseDNS')return {code:'conflict',unexpected:['127.0.0.1']}
       return {error:'unexpected action'}
     })
   })
   await p.click('#refresh')
   await p.waitForSelector('text=网络服务启动中')
   await app.evaluate(()=>{
     const node={name:'test',nodeId:'stable',addresses:['fd00::1'],ip:'fd00::1',dns:'node.mesh.test',online:true}
     globalThis.snapshot={siteId:'test',state:'Running',self:node,peers:[],
       shared:[{...node,name:'NAS',nodeId:'storage',role:'storage',type:'server'}],dnsEnabled:true,magicDNS:true}
   })
   await p.getByText('地址与 DNS',{exact:true}).click()
   await p.click('#close')
   await p.selectOption('#scope','mine')
   assert.equal(await p.locator('.peer').count(),0)
   await p.selectOption('#scope','shared')
   await p.click('.peer .rowname')
   assert.match(await p.locator('#content').textContent(),/共享存储 · TCP 445/)
   await p.getByText('检查系统 DNS',{exact:true}).click()
   await p.waitForSelector('text=解析到了非预期地址')
   await app.evaluate(({powerMonitor})=>{
     globalThis.snapshot={state:'Stopped',peers:[]}
     powerMonitor.emit('resume')
   })
   await p.waitForSelector('text=已断开')
   assert.equal(await p.locator('dialog').isVisible(),false)
   await p.waitForTimeout(2100)
   const actions=await app.evaluate(()=>globalThis.commands)
   assert.ok(actions.every(op=>['status','diagnoseDNS','devices'].includes(op)))
   console.log('NoState recovery, DNS conflict and explicit stop on resume OK')
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

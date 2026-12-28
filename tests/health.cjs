const {_electron}=require('playwright')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/health-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false,theme:'dark'}))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
  const p=await app.firstWindow(),errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(7000)
  await p.waitForSelector('#version:not(:empty)',{state:'attached'})
  await app.evaluate(({ipcMain,BrowserWindow})=>{
   const snap=()=>({state:'Running',account:'demo',siteId:'site',magicDNS:true,dnsEnabled:true,peers:[],shared:[],
    self:{nodeId:'1',name:'PC',online:true,ip:'100.64.0.1',os:'Linux'},hasWarnings:!globalThis.fixed,
    automation:{agent:'0.22.0',sampleAt:Date.now(),diagnosis:{phase:globalThis.fixed?'clear':'limited',auto:true,issue:{code:globalThis.fixed?'':'resolver',since:Date.now()-50000}}}})
   ipcMain.removeHandler('net')
   ipcMain.handle('net',(_,op,q)=>{
    if(op==='status')return snap()
    if(op==='repair'&&q.owner==='1'&&q.site==='site'){
     globalThis.fixed=true
     BrowserWindow.getAllWindows()[0].webContents.send('snapshot',snap())
    }
    return {ok:true}
   })
  })
  await p.click('#refresh')
  await p.waitForSelector('#step .healthMessage')
  assert.match(await p.innerText('#step'),/私网 IP/)
  await p.click('#step .healthMessage button')
  await p.waitForSelector('#healthDetails:popover-open')
  assert.equal(await p.locator('#healthChecks strong').count(),5)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(880,650))
  assert(await p.locator('#healthDetails').evaluate(e=>e.scrollWidth<=e.clientWidth))
  await p.click('#healthRepair')
  await p.waitForSelector('#healthBadge:text("已连接")')
  await p.click('[data-page=home]')
  assert.equal(await p.locator('#step .healthMessage').count(),0)
  await app.evaluate(({BrowserWindow,ipcMain})=>{
    const snapshot=()=>({state:'Running',account:'demo',siteId:'site',stale:true,magicDNS:true,dnsEnabled:true,peers:[],shared:[],
      self:{nodeId:'1',name:'PC',online:false,ip:'100.64.0.1',os:'Linux'},
      automation:{agent:'0.35.0',sampleAt:Date.now(),traffic:[{time:Date.now()-4000,down:1024,up:2048},{time:Date.now(),down:1024,up:2048}],
      diagnosis:{phase:'limited',auto:true,issue:{code:'control',action:'preserve',since:Date.now()-50000},
        continuity:{syncedAt:Date.now()-60000,receivedAt:Date.now(),receiving:true}}}})
    ipcMain.removeHandler('net')
    ipcMain.handle('net',(_,op)=>op==='status'?snapshot():{ok:true})
    BrowserWindow.getAllWindows()[0].webContents.send('snapshot',snapshot())
  })
  await p.waitForSelector('#state:text("已连接 · 同步延迟")')
  await p.click('[data-page=overview]')
  await p.waitForSelector('#rx:has-text("1.0 KB/s")')
  assert.equal(await p.isVisible('#healthRepair'),false)
  assert.match(await p.innerText('#healthBadge'),/仍有流量/)
  assert.equal(await p.locator('#metrics strong').first().innerText(),'—')
  assert.deepEqual(errors,[])
  console.log('Health panel, repair and verified clearing OK')
 }finally{await app.close();fs.rmSync(profile,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1})

const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/desktop-ux-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false,theme:'dark'}))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow()
   p.setDefaultTimeout(9000)
   await p.waitForSelector('#version:not(:empty)',{state:'attached'})
   const errors=[]
   p.on('pageerror',error=>errors.push(error.stack))
   await app.evaluate(({ipcMain})=>{
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(e,op,c)=>{
       if(op==='status')return {account:'test',state:'Running',siteId:'site',self:{nodeId:'1',online:true,name:'local',ip:'100.64.0.1',addresses:['100.64.0.1']},peers:[],shared:[{role:'server',nodeId:'3',name:'cloud-one',online:true,ip:'100.64.0.3',addresses:['100.64.0.3']}]}
       if(op==='devices')return {devices:[]}
       if(op==='fleet'){
        if(c.op==='issue')return {ok:true,until:Date.now()+600000,commands:{online:'github.com',offline:'deploy',compose:'prepare'}}
        if(c.op==='grant')globalThis.granted=c.ids
        return {ok:true,devices:[{name:'studio',id:'1',ips:['100.64.0.1']}],
         servers:[{nodeId:'3',name:'cloud-one',online:true,ips:['100.64.0.3'],fresh:true,seen:Date.now(),
          services:[{port:443,target:'web:8443',tcp:'connected',ids:globalThis.granted||[]},{port:8080,target:'api:8000',tcp:'refused',ids:[]}]}]}
       }
       return {ok:true}
     })
   })
   assert.equal(await p.locator('[data-page=fleet]').count(),0)
   await p.click('#refresh')
   await p.waitForSelector('.peer:has-text("2 个服务"),.peer:has-text("服务异常")')
   assert.equal(await p.locator('.peer[data-id="3"]').count(),1)
   await p.click('.peer[data-id="3"] .rowname')
   await p.click('.fleet-route button')
   await p.check('.fleet-devices input')
   await p.click('#fleetEditor .primary')
   await p.waitForSelector('.fleet-route button:has-text("1 台")')
   for(const width of [1040,760,620]){
    await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setSize(width,680),width)
    await p.waitForTimeout(220)
    assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll('.appbar,.fleet-services,.fleet-route')].filter(el=>el.scrollWidth>el.clientWidth+1).map(x=>x.className||x.id)),[])
   }
   await p.click('#collapse')
   await p.click('[data-open=addDevice]')
   await p.click('#content button:has-text("接入 Docker 服务器")')
   await p.fill('#fleetEditor input','cloud-two')
   await p.click('#fleetEditor .primary')
   await p.waitForSelector('#fleetEditor code')
   for(const [title,expected] of [['在线安装','github.com'],['离线安装','deploy'],['Compose','prepare']]){
    await p.click('#fleetEditor button:has-text("'+title+'")')
    assert.equal(await p.textContent('#fleetEditor code'),expected)
   }
   assert.deepEqual(errors,[])
   console.log('Fleet navigation, grants, setup and layout OK')
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

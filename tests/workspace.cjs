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
     const items=['studio','win','NAS','server'].map((name,i)=>({
       name,ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],nodeId:String(i+1),
       dns:name+'.mesh.example.com',os:i===1?'Windows':'Linux',online:true,path:'direct',route:'直连'
     }))
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(e,op,c)=>{
       if(op==='status')return {account:'demo',state:'Running',siteId:globalThis.other?'second':'first',
         self:items[0],peers:items.slice(1,2),shared:[{...items[2],role:'storage'},{...items[3],role:'app'}]}
       if(op==='settings')return {configured:true,host:'net.example.com',issuer:'auth.example.com',offline:true,theme:'dark',version:'0.18.1'}
       if(op==='devices'||op==='identitySessions')return {login:true}
       if(op==='testService')return {code:'refused'}
       return {ok:true}
     })
   })
   await p.click('#refresh')
   await p.waitForSelector('#state.online')
   const nas='.peer[data-id="3"]'
   for(const id of [2,4,3]){
     const row='.peer[data-id="'+id+'"]'
     assert.deepEqual(await p.locator(row+' button').evaluateAll(buttons=>buttons.map(b=>b.classList[0])),
       ['rowname','ip','pin','more'])
     await p.click(row+' .more')
     assert.deepEqual(await p.locator('#quick button').allTextContents(),['复制 IP 地址','复制私网域名','查看设备详情'])
     await p.keyboard.press('Escape')
     await p.click(row+' .rowname')
     assert.equal(await p.inputValue('#servicePort'),'')
     await p.keyboard.press('Escape')
   }
   await p.click(nas+' .pin')
   assert.equal(await p.locator('.peer').first().getAttribute('data-id'),'3')
   await p.click('#filterButton');await p.selectOption('#order','pins');await p.keyboard.press('Escape')
   assert.equal(await p.locator('.peer').count(),1)
   await p.click(nas+' .rowname')
   if(!await p.isVisible('#servicePort'))await p.click('#networkChecks summary');await p.fill('#servicePort','445')
   await p.click('#checkService')
   await p.waitForSelector('#serviceResult:text("请检查目标服务")')
   await p.click('[data-page=overview]')
   await p.waitForSelector('#attention span:text("445")')
   await p.click('#attention button')
   await p.waitForSelector('#info h2:text("NAS")')
   await p.keyboard.press('Escape')
   await p.click('#filterButton');await p.selectOption('#order','recent');await p.keyboard.press('Escape')
   await p.click(nas+' .pin')
   assert.equal(await p.locator('.peer').first().getAttribute('data-id'),'3')
   await p.click(nas+' .pin')
   await p.reload()
   await p.waitForSelector('#state.online')
   assert.equal(await p.locator(nas+' .pin').getAttribute('aria-pressed'),'true')
   await p.keyboard.press('Control+f')
   assert(await p.locator('#find').evaluate(e=>e===document.activeElement))
   await p.keyboard.insertText('NAS')
   assert.equal(await p.inputValue('#find'),'NAS')
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(800,580))
   await p.click(nas+' .rowname')
   assert(await p.locator('.narrow').isVisible())
   await p.keyboard.press('Escape')
   assert.equal(await p.inputValue('#find'),'NAS')
   await app.evaluate(()=>{globalThis.other=true})
   await p.click('#refresh')
   await p.waitForSelector(nas+' .pin[aria-pressed=false]')
   await p.fill('#find','')
   for(const zoom of [1,1.25,1.5]){
     await app.evaluate(({BrowserWindow},z)=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(z),zoom)
     for(const page of ['home','overview','settings']){
       await p.click('[data-page='+page+']')
       await p.waitForTimeout(180)
       const over=await p.evaluate(()=>[...document.querySelectorAll('.appbar,.network-list,#list,#inspector,#overview,.settings-body')].filter(n=>n.offsetWidth&&n.scrollWidth>n.clientWidth+1).map(n=>n.className||n.id))
       assert.deepEqual(over,[],page+' '+zoom+' overflow '+over)
     }
   }
   assert.deepEqual(errors,[])
   console.log('Device actions, pins, scope, diagnostics and zoom OK')
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

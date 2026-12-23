const {_electron}=require('playwright')
const path=require('node:path')
const assert=require('node:assert/strict')
const fs=require('node:fs')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/session-test-'))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:profile+'/no.sock'}})
 try{
   const page=await app.firstWindow()
   await page.waitForSelector('#version:not(:empty)',{state:'attached'})
   await app.evaluate(({session,dialog})=>{
     dialog.showMessageBox=async()=>({response:1})
     const s=session.fromPartition('persist:perceptleap-identity')
     globalThis.renewals=0
     s.protocol.handle('https',req=>{
       if(req.url.endsWith('/devices/login'))return Response.redirect(new URL('complete',req.url).href)
       if(req.url.endsWith('/devices/renew')){
         globalThis.renewals++
         return Response.redirect(new URL('complete',req.url).href)
       }
       return new Response('<html>Test</html>',{headers:{'content-type':'text/html'}})
     })
   })
   const check=async(set=false)=>app.evaluate(async({BrowserWindow,session},set)=>{
     const popup=BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.webContents)
     const s=popup.webContents.session
     if(s===session.defaultSession||!s.isPersistent())throw Error('Wrong session')
     const url='https://auth.example.com/'
     if(set)await s.cookies.set({url,name:'authentik_session',value:'test',secure:true,httpOnly:true})
     const cookies=await s.cookies.get({url,name:'authentik_session'})
     if(BrowserWindow.getAllWindows().length!==1)throw Error('unexpected popup')
     return cookies.length
   },set)
   await page.click('[data-page=settings]');await page.click('[data-section=identity]')
   await page.click('#account')
   await page.waitForSelector('#identityPanel[open]')
   await app.evaluate(async({BrowserWindow})=>{
     const wc=BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.webContents).webContents
     for(let n=0;n<80;n++){
       if(wc.getURL()==='https://auth.example.com/if/user/')return
       await new Promise(r=>setTimeout(r,50))
     }
     throw Error('Account did not open via SSO')
   })
   assert.equal(await check(true),1)
   await page.click('#identityBack')
   await page.waitForSelector('#identityPanel',{state:'hidden'})
   await page.click('#account')
   assert.equal(await check(),1)
   await page.click('#identityBack')
   await page.waitForSelector('#identityPanel',{state:'hidden'})
   await app.evaluate(({app,BrowserWindow})=>{
     globalThis.shown=false
     app.on('browser-window-created',(_,w)=>w.on('show',()=>{globalThis.shown=true}))
     const main=BrowserWindow.getAllWindows().find(w=>!w.getParentWindow())
     main.webContents.send('tray-open','devices')
   })
   await page.waitForSelector('#workspace')
   const result=await page.evaluate(()=>network.call('devices',{action:'list'}))
   assert(result.login)
   assert.deepEqual(await app.evaluate(()=>[globalThis.renewals,globalThis.shown]),[1,false])
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('tray-open','settings'))
   await page.waitForSelector('#settings')
   await page.click('#clearIdentity')
   await page.waitForSelector('text=已清除应用内登录会话',{timeout:4000})
   await page.click('#account')
   assert.equal(await check(),0)
   await page.click('#identityBack')
   await app.evaluate(({session})=>{
     const s=session.fromPartition('persist:perceptleap-identity')
     s.protocol.unhandle('https')
     s.protocol.handle('https',async()=>{await new Promise(r=>setTimeout(r,240));return new Response('slow')})
   })
   for(let i=0;i<8;i++){
     await page.click('#account')
     await page.waitForSelector('#identityPanel[open]')
     await page.click('#identityBack')
     await page.waitForSelector('#identityPanel',{state:'hidden'})
   }
   await page.waitForTimeout(450)
   assert(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length===1&&
       !BrowserWindow.getAllWindows()[0].contentView.children.some(v=>v.webContents)))
   console.log('Repeated cancellation during load OK')
   console.log('Session shared across windows, isolated from desktop and cleared on demand')
 }finally{await app.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

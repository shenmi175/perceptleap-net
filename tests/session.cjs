const {_electron}=require('playwright')
const path=require('node:path')
const assert=require('node:assert/strict')
const fs=require('node:fs')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/session-test-'))
 const app=await _electron.launch({executablePath:process.env.ELECTRON,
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
       if(req.url.endsWith('/devices/login')){
         globalThis.renewals++
         return Response.redirect(new URL('complete',req.url).href)
       }
       return new Response('<html>Test</html>',{headers:{'content-type':'text/html'}})
     })
   })
   const check=async(set=false)=>app.evaluate(async({BrowserWindow,session},set)=>{
     const popup=BrowserWindow.getAllWindows().find(w=>w.getParentWindow())
     const s=popup.webContents.session
     if(s===session.defaultSession||!s.isPersistent())throw Error('Wrong session')
     const url='https://auth.example.com/'
     if(set)await s.cookies.set({url,name:'test-identity',value:'test',secure:true,httpOnly:true})
     const cookies=await s.cookies.get({url,name:'test-identity'})
     popup.destroy()
     return cookies.length
   },set)
   await page.click('#account')
   assert.equal(await check(true),1)
   await page.click('#account')
   assert.equal(await check(),1)
   const visible=await app.evaluate(async({app,BrowserWindow})=>{
     let shown=false
     app.on('browser-window-created',(_,w)=>w.on('show',()=>{shown=true}))
     const main=BrowserWindow.getAllWindows().find(w=>!w.getParentWindow())
     main.webContents.send('tray-open','devices')
     for(let i=0;i<100;i++){
       if(globalThis.renewals&&BrowserWindow.getAllWindows().length===1)return shown
       await new Promise(r=>setTimeout(r,100))
     }
     throw Error('silent SSO did not complete')
   })
   assert.equal(visible,false)
   await page.waitForSelector('#manageHint button')
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].webContents.send('tray-open','settings'))
   await page.waitForSelector('#settings')
   await page.click('#clearIdentity')
   await page.waitForSelector('text=已清除应用内登录会话',{timeout:4000})
   await page.click('#account')
   assert.equal(await check(),0)
   console.log('Session shared across windows, isolated from desktop and cleared on demand')
 }finally{await app.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1})

const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/remember-'))
 const run=async fn=>{
   const app=await _electron.launch({executablePath:require('./electron-runtime')(),
     args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
     env:{...process.env,PLNET_TEST_SOCKET:profile+'/no.sock'}})
   try{
     const page=await app.firstWindow()
     await page.waitForSelector('#version:not(:empty)',{state:'attached'})
     await app.evaluate(({session,dialog})=>{
       dialog.showMessageBox=async()=>({response:1})
       const s=session.fromPartition('persist:perceptleap-identity')
       globalThis.calls=[]
       s.protocol.handle('https',async req=>{
         const route=new URL(req.url).pathname
         globalThis.calls.push(req.method+' '+route)
         if(route.endsWith('/renew')){
           await new Promise(r=>setTimeout(r,150))
           return Response.redirect(new URL('required',req.url).href)
         }
         if(route.endsWith('/me/'))return Response.json({user:{username:'test',pk:7}})
         if(req.url.includes('?')&&route.endsWith('/authenticated_sessions/'))return Response.json({results:[
           {uuid:'b'.repeat(32),user:7,current:true,expires:'2099-01-01T00:00:00Z'},
           {uuid:'c'.repeat(32),user:7,current:false,expires:'2099-01-01T00:00:00Z'}]})
         if(route.endsWith('/authenticated_sessions/'))return Response.json({results:[
           {uuid:'a'.repeat(32),current:false},{uuid:'b'.repeat(32),current:true}]})
         return new Response('ok')
       })
     })
     await fn(app,page)
   }finally{await app.close()}
 }
 const seed=async(app,persistent)=>app.evaluate(async({session},persistent)=>{
   const s=session.fromPartition('persist:perceptleap-identity')
   for(const name of ['authentik_session','authentik_csrf']){
     const keep=persistent||name==='authentik_csrf'
     await s.cookies.set({url:'https://auth.example.com/',name,value:'example',secure:true,
       httpOnly:name==='authentik_session',...(keep?{expirationDate:Date.now()/1000+3600}:{})})
   }
   await s.cookies.flushStore()
 },persistent)
 const list=page=>page.evaluate(()=>Promise.all([1,2,3].map(()=>network.call('devices',{action:'list'}))))
 await run(app=>seed(app,false))
 await run(async(app,page)=>{
   await list(page)
   assert.deepEqual(await app.evaluate(()=>globalThis.calls),[])
   await seed(app,true)
 })
 await run(async(app,page)=>{
   assert((await list(page)).every(r=>r.login))
   assert.deepEqual(await app.evaluate(()=>globalThis.calls),['GET /_islet/devices/renew','GET /_islet/devices/required'])
   assert.equal(await page.locator('#identityPanel[open]').count(),0)
   await page.click('[data-page=settings]');await page.click('[data-section=identity]')
   await page.waitForSelector('#currentSession:text("已记住本机")',{timeout:6000})
   assert.equal(await page.locator('.session-row').count(),1)
   await page.click('#clearIdentity')
   await page.waitForSelector('text=已清除应用内登录会话',{timeout:8000})
   assert.deepEqual(await app.evaluate(()=>globalThis.calls.slice(2)),[
     'GET /api/v3/core/users/me/','GET /api/v3/core/authenticated_sessions/',
     'GET /api/v3/core/authenticated_sessions/','DELETE /api/v3/core/authenticated_sessions/'+'b'.repeat(32)+'/'])
 })
 await run(async(app,page)=>{
   await list(page)
   assert.deepEqual(await app.evaluate(()=>globalThis.calls),[])
 })
 console.log('Restart opt-in/out, concurrent silent renewal, current-session logout OK')
})().catch(e=>{console.error(e);process.exitCode=1})

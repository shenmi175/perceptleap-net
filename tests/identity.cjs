const { _electron }=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
;(async()=>{
 assert.ok(process.argv[2]&&process.env.PLNET_TEST_SITE,'Specify a test socket and PLNET_TEST_SITE')
 const {issuer}=require('../desktop/site').parse(process.env.PLNET_TEST_SITE)
 const profile=fs.mkdtempSync(path.resolve('.cache/auth-check-'))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:process.argv[2]}})
 try{
  const p=await app.firstWindow()
  assert.equal(await p.evaluate(async()=>(await network.call('settings')).externalBrowser),false)
  await app.evaluate(({shell})=>{
    globalThis.externalCalls=0
    shell.openExternal=async()=>{globalThis.externalCalls++}
  })
  const start=Date.now()
  await p.getByRole('button',{name:'加入网络',exact:true}).click({timeout:10000})
  await p.getByRole('button',{name:'登录并注册设备'}).click({timeout:10000})
  await app.evaluate(async({BrowserWindow})=>{
   for(let i=0;i<150;i++){
     const w=BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.webContents)
     if(w)return
     await new Promise(r=>setTimeout(r,120))
   }
   throw Error('Login window missing')
  })
  console.log('identity opened ms',Date.now()-start)
  const result=await app.evaluate(async({BrowserWindow,session},issuer)=>{
    for(let i=0;i<180;i++){
      const wc=BrowserWindow.getAllWindows()[0].contentView.children.find(v=>v.webContents)?.webContents
      if(!wc)return 'window closed'
      if(wc.getURL().startsWith(issuer+'/')){
        const valid=await wc.executeJavaScript("typeof window.network==='undefined' && typeof require==='undefined' && !!document.querySelector('input')")
        if(valid&&BrowserWindow.getAllWindows().length===1&&wc.session!==session.defaultSession&&wc.session.isPersistent())return 'isolated form'
      }
      await new Promise(r=>setTimeout(r,300))
    }
    return 'form timed out'
  },issuer)
  assert.equal(await app.evaluate(()=>globalThis.externalCalls),0)
  assert.equal(result,'isolated form')
  console.log('auth form isolated, ms',Date.now()-start)
 }finally{await app.close()}
})().catch(e=>{console.error(e.message.slice(0,200));process.exitCode=1})

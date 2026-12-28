const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/paired-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false}))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow()
   p.on("pageerror",e=>console.error(e.message))
   p.setDefaultTimeout(9000)
   await p.waitForSelector('#version:not(:empty)',{state:'attached'})
   const backend=await app.evaluate(({safeStorage})=>{
     if(!safeStorage.isEncryptionAvailable()||safeStorage.decryptString(safeStorage.encryptString('pair'))!=='pair')throw Error('keyring')
     return safeStorage.getSelectedStorageBackend()
   })
   console.log('Electron key storage',backend)
   assert.notEqual(backend,'basic_text')
   await app.evaluate(({ipcMain},qr)=>{
     let authorized=false
     const nodes=['laptop','desktop','old-desktop'].map((name,i)=>({id:String(i+1),nodeId:String(i+1),name,
       ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],current:i===0,online:i<2,note:'',seen:'2026-10-02T10:10:00Z'}))
     ipcMain.removeHandler('net')
     let watcher
     function handle(e,op,c){
       if(op==='watchPair'){
         const {pairWatch}=process.getBuiltinModule('module').createRequire(process.cwd()+'/tests/paired.cjs')('../desktop/background/pair-watch')
         watcher?.stop()
         watcher=pairWatch({paused:()=>false,read:x=>handle(e,'pair',x),emit:msg=>e.sender.send('pair-state',msg)})
         return watcher.start(c)
       }
       if(op==='stopPolling'){watcher?.stop();return true}
       if(op==='pairDelay')return new Promise(resolve=>setTimeout(()=>resolve(true),100))

       if(op==='status')return {state:globalThis.stopped?'Stopped':'Running',self:nodes[0],peers:nodes.slice(1),shared:globalThis.stopped?[]:[{nodeId:'4',name:'NAS',role:'storage',dns:'storage.example.test',ip:'100.64.0.4',addresses:['100.64.0.4'],online:true}]}
       if(op==='sessions')return {}
       if(op==='pair'){
         if(c.op==='setPrimary')globalThis.primary=true
         if(c.op==='issue')return {ok:true,qr,invite:'session',target:'123456789@net.test',group:'net.test/ABCD-EFGH-2345',until:Date.now()+300000}
         if(c.op==='attach')return {ok:true,match:'112233',until:Date.now()+30000}
         if(c.op==='withdraw')globalThis.withdrawn=true
         if(c.op==='poll'){
           if(!globalThis.retried){globalThis.retried=true;return {code:'timeout',error:'暂时超时'}}
           return {ok:true,state:'approved'}
         }
         if(c.op==='pending'&&globalThis.approved)return {ok:true,state:'approved',nodeId:'2'}
         if(c.op==='pending')return {ok:true,state:'requested',ref:'guest',name:'Laptop',os:'android'}
         if(c.op==='approve'){
           globalThis.approved=!c.match&&c.ref==='guest'
           globalThis.attempts=(globalThis.attempts||0)+1
           return {error:'超时',code:'timeout'}
         }
         if(c.op==='cancel')globalThis.cancelled=c.ref==='session'
         return {ok:true,primary:!!globalThis.primary,number:'123456789'}
       }
       if(op==='copy')return {ok:true}
       if(op==='downloadClient'){globalThis.requested=c;return {ok:true}}
       if(op!=='devices')throw Error(op)
       if(c.action==='authorize'){authorized=true;e.sender.send('identity-closed');return {ok:true}}
       if(!authorized)return {login:true}
       if(c.action==='list')return {devices:nodes,writable:true}
       const n=nodes.find(n=>n.id===c.id)
       if(c.action==='note')n.note=c.value
       if(c.action==='rename')n.name=c.value
       if(c.action==='delete')nodes.splice(nodes.indexOf(n),1)
       return {ok:true}
     }
     ipcMain.handle('net',handle)
   },require('../desktop/qr')('isletlink://pair/net.test/123456789/'+'ab'.repeat(32)+'#012345'))
   await p.click('#refresh')
   await p.waitForSelector('#list .rowname')
   await p.click('[data-page=settings]')
   await p.click('[data-section=identity]')
   await p.click('#setPrimary')
   await p.waitForSelector('#primaryState:text("本机为主设备")')
   await p.click('[data-page=home]')
   const issue=async()=>{
     await p.click('#workspace [data-open=addDevice]')
     await p.waitForSelector('.group-code:text("net.test/ABCD-EFGH-2345")')
     await p.waitForSelector('.pair-codes canvas')
     // Compare CSS box dimensions without animation transforms or subpixel rounding.
     const size=await p.locator('.pair-codes canvas').evaluate(el=>({
       width:el.clientWidth,height:el.clientHeight,square:el.width===el.height
     }))
     assert(size.width>=170&&size.width===size.height&&size.square,JSON.stringify(size))
     assert(await p.locator('.pair-block').evaluate(n=>n.scrollWidth<=n.clientWidth+1))
   }
   await issue()
   await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(w=>w.webContents.send('hide-pair-code')))
   await p.waitForSelector('.pair-codes canvas',{state:'detached'})
   assert.equal(await p.locator('.group-code').count(),0)
   await p.click('#close')
   for(let i=0;i<40&&!await app.evaluate(()=>globalThis.cancelled);i++)await p.waitForTimeout(100)
   assert(await app.evaluate(()=>globalThis.cancelled))
   await issue()
   const approve=p.getByText('允许加入',{exact:true})
   await approve.waitFor()
   assert.equal(await p.locator('.pair-codes canvas').count(),0)
   assert.match(await p.locator('.pair-block').innerText(),/Android/)
   assert(await approve.isEnabled())
   await p.evaluate(()=>{
     const observer=new MutationObserver(()=>{
       if(document.body.innerText.includes('已批准，等待设备上线')){
         window.awaitedNode=true;observer.disconnect()
       }
     })
     observer.observe(document.body,{childList:true,subtree:true,characterData:true})
   })
   await approve.click()
   await p.waitForFunction(()=>window.awaitedNode===true)
   await p.waitForSelector('text=已批准，新设备已上线')
   assert.equal(await app.evaluate(()=>globalThis.attempts),1)
   await p.click('#close')
   await p.waitForTimeout(200)
   await p.evaluate(()=>pairView.attach())
   await p.waitForSelector('.pair-block, button:has-text("撤回请求")')
   await p.waitForFunction(()=>!document.querySelector('dialog').open)
   assert(await app.evaluate(()=>globalThis.retried&&!globalThis.withdrawn))
   console.log('Primary selection, cancellation and approval UI OK')
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/paired-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false}))
 const app=await _electron.launch({executablePath:process.env.ELECTRON,
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow()
   p.setDefaultTimeout(9000)
   await p.waitForSelector('#version:not(:empty)',{state:'attached'})
   const backend=await app.evaluate(({safeStorage})=>{
     if(!safeStorage.isEncryptionAvailable()||safeStorage.decryptString(safeStorage.encryptString('pair'))!=='pair')throw Error('keyring')
     return safeStorage.getSelectedStorageBackend()
   })
   console.log('Electron key storage',backend)
   assert.notEqual(backend,'basic_text')
   await app.evaluate(({ipcMain})=>{
     let authorized=false
     const nodes=['laptop','desktop','old-desktop'].map((name,i)=>({id:String(i+1),nodeId:String(i+1),name,
       ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],current:i===0,online:i<2,note:'',seen:'2026-10-02T10:10:00Z'}))
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(e,op,c)=>{
       if(op==='status')return {state:globalThis.stopped?'Stopped':'Running',self:nodes[0],peers:nodes.slice(1),shared:globalThis.stopped?[]:[{nodeId:'4',name:'NAS',role:'storage',dns:'storage.example.test',ip:'100.64.0.4',addresses:['100.64.0.4'],online:true}]}
       if(op==='sessions')return {}
       if(op==='pair'){
         if(c.op==='setPrimary')globalThis.primary=true
         if(c.op==='issue')return {ok:true,invite:'session',target:'123456789@net.test',code:'ABCD6789',until:Date.now()+300000}
         if(c.op==='attach')return {ok:true,match:'112233',until:Date.now()+30000}
         if(c.op==='withdraw')globalThis.withdrawn=true
         if(c.op==='poll'){
           if(!globalThis.retried){globalThis.retried=true;return {code:'timeout',error:'暂时超时'}}
           return {ok:true,state:'approved'}
         }
         if(c.op==='pending'&&globalThis.approved)return {ok:true,state:'approved',nodeId:'2'}
         if(c.op==='pending')return {ok:true,state:'requested',ref:'guest',name:'Laptop',os:'win32'}
         if(c.op==='approve'){
           globalThis.approved=c.match==='012345'&&c.ref==='guest'
           globalThis.attempts=(globalThis.attempts||0)+1
           return {error:'超时',code:'timeout'}
         }
         if(c.op==='cancel')globalThis.cancelled=c.ref==='session'
         return {ok:true,primary:!!globalThis.primary,number:'123456789'}
       }
       if(op==='loginHint')return {text:'alex@net.sample.test',hasUser:true}
       if(op==='copyLoginHint')return {ok:c==='alex@net.sample.test'}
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
     })
   })
   await p.click('#refresh')
   await p.waitForSelector('#list .rowname')
   await p.click('[data-page=settings]')
   await p.click('[data-section=identity]')
   await p.click('#setPrimary')
   await p.waitForSelector('#primaryState:text("123456789")')
   await p.click('[data-page=home]')
   const issue=async()=>{
     await p.click('#workspace [data-open=addDevice]')
     await p.getByText('生成配对码',{exact:true}).click()
     await p.waitForSelector('.pair-digits:text("ABCD-6789")')
   }
   await issue()
   await p.click('#close')
   await p.waitForTimeout(200)
   assert(await app.evaluate(()=>globalThis.cancelled))
   await issue()
   const approve=p.getByText('允许加入',{exact:true})
   await approve.waitFor()
   assert(await approve.isDisabled())
   await p.getByLabel('核对数字').fill('012345')
   await approve.click()
   await p.waitForSelector('text=已批准，等待设备上线')
   await p.waitForSelector('text=已批准，新设备已上线')
   assert.equal(await app.evaluate(()=>globalThis.attempts),1)
   await p.click('#close')
   await p.waitForTimeout(200)
   await p.evaluate(()=>pairView.attach())
   await p.waitForSelector('text=重新查询')
   await p.waitForFunction(()=>!document.querySelector('dialog').open)
   assert(await app.evaluate(()=>globalThis.retried&&!globalThis.withdrawn))
   console.log('Primary selection, cancellation and approval UI OK')
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

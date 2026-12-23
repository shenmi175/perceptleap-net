// Run from a temporary app directory with a separate Chromium profile.
const fs=require('node:fs')
const path=require('node:path')
const {spawnSync}=require('node:child_process')
if(!process.versions.electron){
 const profile=fs.mkdtempSync(path.resolve('.cache/first-run-'))
 fs.cpSync(path.resolve('desktop'),profile,{recursive:true})
 fs.writeFileSync(path.join(profile,'package.json'),JSON.stringify({name:'test-first-run',main:'start.cjs'}))
 fs.writeFileSync(path.join(profile,'start.cjs'),'require('+JSON.stringify(__filename)+')')
 const result=spawnSync(require('./electron-runtime')(),['--no-sandbox','--user-data-dir='+profile,profile],{stdio:'inherit',timeout:30000})
 process.exit(result.status??1)
}
const {app,dialog}=require('electron')
const assert=require('node:assert/strict')
const site=require('../desktop/site')
delete site.server
let promptText
const discovery=require('../desktop/discovery')
const fingerprint='a'.repeat(64)
let active=false,discovered=0,confirmed=0
discovery.discover=async(host,pin)=>{
 discovered++
 assert.equal(host.toLowerCase(),'vpn.sample.test')
 if(!active&&!pin)throw Error('first')
 if(pin&&pin!==fingerprint)throw Error('mismatch')
 return {server:'https://vpn.sample.test',issuer:'https://auth.sample.test',fingerprint,enrolled:active}
}
dialog.showMessageBox=async (...args)=>{if(args.length===2)confirmed++;promptText=args.at(-1).detail;return {response:0}}
dialog.showOpenDialog=async()=>{picker=true;return {canceled:true}}
dialog.showErrorBox=title=>{console.error(title);app.exit(1)}
app.once('browser-window-created',(_,win)=>{
 win.setSize(800,580)
 const wc=win.webContents
 wc.once('did-finish-load',async()=>{
   try{
     const ready=await wc.executeJavaScript(`(async()=>{
       const q=s=>document.querySelector(s)
       for(let i=0;i<100&&q('#servers').hidden;i++)await new Promise(r=>setTimeout(r,20))
       if(q('#servers').hidden||!q('#workspace').hidden||!q('[data-page=home]').hidden)return false
       if(!(await network.call('login')).error)return false
       if(q('#accountFields').hidden||!q('#serverFields').hidden)return false
       q('#usePair').click()
       if(q('#pairFields').hidden||q('#pairCode').disabled||!q('#pairCode').required)return false
       q('#pairTarget').value='isletlink://pair/test'
       q('#pairTarget').dispatchEvent(new Event('input'))
       if(!q('#pairCode').parentElement.hidden||q('#pairCode').required)return false
       const pairSubmit=async(cancel=false)=>{
         q('#setup .primary').click()
         if(q('#setup .primary').textContent!=='正在请求配对…')throw Error('no progress')
         if(cancel){
           while(!q('#pairReview').open)await new Promise(r=>setTimeout(r,10))
           if(q('#pairHost').textContent!=='https://vpn.sample.test')throw Error('incorrect host')
           if(!(await network.call('pairDecision',{id:'stale',action:'approve'})).error)throw Error('stale accepted')
           q('#pairBack').click()
         }
         while(q('#setup .primary').disabled)await new Promise(r=>setTimeout(r,10))
         return q('#setup [role=status]').textContent
       }
       if(!(await pairSubmit()).includes('缺少'))return false
       q('#pairTarget').value='isletlink://pair/vpn.sample.test/123456789/'+'a'.repeat(64)+'#ABCD6789'
       if(!(await pairSubmit(true)).includes('已取消'))return false
       q('#useAccount').click()
       if(!q('#pairTarget').disabled)return false
       q('#loginId').value='alex@vpn.sample.test'
       const submit=async()=>{
         q('#setup .primary').click()
         while(q('#setup .primary').disabled)await new Promise(r=>setTimeout(r,10))
         return q('#setup [role=status]').textContent
       }
       if(!(await submit()).includes('尚未初始化')||q('#networkHost').value!=='vpn.sample.test')return false
       q('#sitePin').value='b'.repeat(64)
       if(!(await submit()).includes('不匹配'))return false
       q('#sitePin').value='a'.repeat(64)
       await submit()
       q('#useAccount').click()
       return !q('#accountFields').hidden
     })()`)
     assert(ready)
     assert.equal(confirmed,0)
     assert.equal(discovered,3)
     assert.match(promptText,/https:\/\/vpn.sample.test\n身份服务　https:\/\/auth.sample.test/)
     active=true
     // Exercise the Windows command boundary without launching a privileged process.
     let invocation,relaunch=false
     const child=require('node:child_process')
     child.execFile=(file,args,options,done)=>{invocation={file,args,options};done(null,'','')}
     app.relaunch=()=>{relaunch=true}
     app.quit=()=>{}
     dialog.showMessageBox=async(...args)=>({response:args.length===2?0:1})
     const platform=Object.getOwnPropertyDescriptor(process,'platform')
     process.env.SystemRoot='C:/Windows'
     Object.defineProperty(process,'platform',{value:'win32'})
     try{
       await wc.executeJavaScript("network.call('configure',{account:'alex@vpn.sample.test'})")
       assert(relaunch)
       relaunch=false
       const failPair=async()=>wc.executeJavaScript(`(async()=>{
         if(document.querySelector('#pairFields').hidden)document.querySelector('#usePair').click()
         const b=document.querySelector('#setup .primary')
         b.click()
         b.click()
         while(!document.querySelector('#pairReview').open)await new Promise(r=>setTimeout(r,10))
         const accept=document.querySelector('#pairAccept')
         accept.click()
         accept.click()
         while(b.disabled)await new Promise(r=>setTimeout(r,10))
         const status=document.querySelector('#setup [role=status]')
         if(status.getBoundingClientRect().bottom>innerHeight+1)throw Error('status clipped')
         return status.textContent
       })()`)
       const discover=discovery.discover
       for(const [code,hint] of [['ENOTFOUND',/DNS/],['ETIMEDOUT',/超时/]]){
         let calls=0
         discovery.discover=async()=>{calls++;throw Object.assign(Error('network'),{code})}
         assert.match(await failPair(),hint)
         assert.equal(calls,1)
         assert(!relaunch)
       }
       discovery.discover=discover
       global.fetch=async()=>Response.json({error:'code'},{status:403})
       assert.match(await failPair(),/配对码错误/)
       assert(!relaunch)
       let requests=0
       global.fetch=async(url,options)=>{
         requests++
         assert.equal(url,'https://vpn.sample.test/_islet/devices/pair')
         assert.equal(JSON.parse(options.body).action,'reserve')
         return Response.json({ok:true,ticket:'b'.repeat(48),until:Date.now()+300000})
       }
       app.relaunch=({args})=>{relaunch=args.includes('--continue-pair')}
       await wc.executeJavaScript(`(async()=>{
         if(document.querySelector('#pairFields').hidden)document.querySelector('#usePair').click()
         const b=document.querySelector('#setup .primary')
         b.click()
         while(!document.querySelector('#pairReview').open)await new Promise(r=>setTimeout(r,10))
         const accept=document.querySelector('#pairAccept')
         accept.click()
         accept.click()
         while(b.disabled)await new Promise(r=>setTimeout(r,10))
       })()`)
       assert.equal(requests,1)
     }finally{Object.defineProperty(process,'platform',platform)}
     assert(relaunch)
     assert.match(invocation.file,/powershell.exe$/)
     assert.match(invocation.args.at(-1),/-Verb RunAs -Wait/)
     assert.equal(invocation.options.env.ISLET_PIN,fingerprint)
     assert.equal(invocation.options.env.ISLET_NETWORK,'vpn.sample.test')
     assert.equal(invocation.options.env.ISLET_IDENTITY,'auth.sample.test')
     console.log('Pair confirmation, explicit cancellation, stale decision, single submission and simulated Windows activation OK')
     app.exit(0)
   }catch(e){console.error(e);app.exit(1)}
 })
})
require('../desktop/main')

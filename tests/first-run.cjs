// Run from a temporary app directory with a separate Chromium profile.
const fs=require('node:fs')
const path=require('node:path')
const {spawnSync}=require('node:child_process')
if(!process.versions.electron){
 const profile=fs.mkdtempSync(path.resolve('.cache/first-run-'))
 for(const file of ['setup.html','setup.js','style.css','icon.png'])fs.copyFileSync(path.resolve('desktop',file),path.join(profile,file))
 fs.writeFileSync(path.join(profile,'package.json'),JSON.stringify({name:'test-first-run',main:'start.cjs'}))
 fs.writeFileSync(path.join(profile,'start.cjs'),'require('+JSON.stringify(__filename)+')')
 const result=spawnSync(process.env.ELECTRON,['--no-sandbox','--user-data-dir='+profile,profile],{stdio:'inherit',timeout:30000})
 process.exit(result.status??1)
}
const {app,dialog}=require('electron')
const assert=require('node:assert/strict')
const site=require('../desktop/site')
delete site.server
let promptText,picker=false
dialog.showMessageBox=async opts=>{promptText=opts.detail;return {response:0}}
dialog.showOpenDialog=async()=>{picker=true;return {canceled:true}}
dialog.showErrorBox=title=>{console.error(title);app.exit(1)}
app.once('browser-window-created',(_,win)=>{
 const wc=win.webContents
 wc.once('did-finish-load',async()=>{
   try{
     const submit=value=>wc.executeJavaScript(`(async()=>{
       document.querySelector('#code').value=${JSON.stringify(value)}
       document.querySelector('.primary').click()
       while(document.querySelector('.primary').disabled)await new Promise(r=>setTimeout(r,10))
       return document.querySelector('[role=status]').textContent
     })()`)
     assert.match(await submit('islet:bad.test/a.test?token=example'),/请检查/)
     assert.equal(promptText,undefined)
     assert.equal(await submit('islet:vpn.sample.test/login.sample.test'),'')
     assert.match(promptText,/https:\/\/vpn.sample.test\n身份服务　https:\/\/login.sample.test/)
     await wc.executeJavaScript("document.querySelector('#file').click()")
     for(let i=0;i<50&&!picker;i++)await new Promise(r=>setTimeout(r,20))
     assert(picker)
     console.log('First launch site-code validation, confirmation and cancellation OK')
     app.exit(0)
   }catch(e){console.error(e);app.exit(1)}
 })
})
require('../desktop/main')

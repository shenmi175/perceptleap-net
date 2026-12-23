// Restart a trusted machine without cookies. Only the engine and network
// endpoints are simulated. Exercise the actual key store, IPC and approval UI.
const {_electron}=require('playwright')
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/primary-test-'))
 fs.cpSync(path.resolve('desktop'),profile,{recursive:true})
 fs.writeFileSync(path.join(profile,'package.json'),JSON.stringify({name:'primary-test',main:'start.cjs'}))
 fs.writeFileSync(path.join(profile,'start.cjs'),`
   const src=${JSON.stringify(path.resolve('desktop'))}
   const {app,safeStorage,dialog}=require('electron')
   const site=require(src+'/site')
   site.fingerprint='a'.repeat(64)
   const keys=require(src+'/pair-keys')
   const fs=require('node:fs')
   app.whenReady().then(()=>{
     const file=__dirname+'/pair-primary.bin'
     if(!fs.existsSync(file))fs.writeFileSync(file,safeStorage.encryptString(JSON.stringify({key:keys.generate(),id:'7',fingerprint:site.fingerprint})))
   })
   require(src+'/discovery').discover=async()=>({...site,enrolled:true})
   require(src+'/engine').engine=()=>({
     status:async()=>({state:'Running',self:{nodeId:'7',name:'PC',online:true,addresses:[]},peers:[],shared:[],siteId:'abc'}),
     close(){},invalidate(){}
   })
   dialog.showMessageBox=async()=>({response:0})
   global.approvals=0
   global.fetch=async(url,opts)=>{
     if(url!==site.server+'/_islet/devices/primary'||opts.credentials!=='omit')throw Error('unexpected endpoint')
     const {action,proof}=JSON.parse(opts.body),cmd=JSON.parse(proof.payload)
     if(cmd.scope!=='pair-v1'||cmd.id!=='7'||cmd.op!==action)throw Error('invalid scope')
     if(action==='primaryStatus')return Response.json({ok:true,primary:true,number:'123456789'})
     if(action==='issue')return Response.json({ok:true,number:'123456789',code:'ABCD6789',until:Date.now()+300000})
     if(action==='pending')return Response.json({ok:true,state:'requested',ref:'abc',name:'PC2',os:'win32'})
     if(action==='approve'&&cmd.match==='012345'&&cmd.ref==='abc'){
       global.approvals++
       return Response.json({ok:true})
     }
     throw Error('unexpected command')
   }
   require(src+'/main')
 `)
 for(const restart of [false,true]){
   const app=await _electron.launch({executablePath:require('./electron-runtime')(),env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'unused.sock')},args:['--ozone-platform=x11','--no-sandbox','--user-data-dir='+profile,profile]})
   try{
     const p=await app.firstWindow({timeout:10000})
     p.setDefaultTimeout(8000)
     await p.waitForSelector('#state:text("已连接")')
     await p.click('[data-page=settings]')
     await p.click('[data-section=identity]')
     await p.waitForSelector('#primaryState:text("本机为主设备")')
     if(!restart)continue
     await p.click('[data-page=home]')
     await p.click('#workspace [data-open=addDevice]')
     await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].focus())
     await p.getByText('生成配对码',{exact:true}).click()
     await p.getByLabel('核对数字').fill('012345')
     const approve=p.getByText('允许加入',{exact:true})
     await approve.click()
     await p.waitForSelector('#pairHost:text("012345")')
     await p.click('#pairBack')
     await p.waitForSelector('text=尚未批准')
     assert.equal(await app.evaluate(()=>global.approvals),0)
     await approve.click()
     await p.waitForSelector('#pairReview[open]')
     await p.click('#pairAccept')
     await p.waitForFunction(()=>document.body.innerText.includes('已批准，等待设备上线')||
       document.querySelector('.pair-block input')?.disabled===false,null,{timeout:8000})
     const feedback=await p.locator('.pair-block').innerText()
     assert.match(feedback,/已批准，等待设备上线/,'Approval feedback: '+feedback.replace(/[0-9A-Z]{4,}/g,'…'))
     assert.equal(await app.evaluate(()=>global.approvals),1)
   }finally{await app.close()}
 }
 console.log('Primary restart, no web session, back and approve OK')
})().catch(e=>{console.error(e);process.exitCode=1})

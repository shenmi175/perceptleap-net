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
     if(action==='issue')return Response.json({ok:true,number:'000000000',code:'ABCDEFGH2345',invite:'test-invite',until:Date.now()+300000})
     if(action==='pending'&&cmd.followServer){
       if(cmd.invite!=='test-invite'||global.approvals!==1)throw Error('unbound check')
       if(!global.waited){global.waited=true;return Response.json({ok:true,state:'starting'})}
       return Response.json({ok:true,state:'online',name:'PC2',nodeId:'16'})
     }
     if(action==='pending')return Response.json({ok:true,state:'requested',ref:'abc',name:'PC2',os:'server'})
     if(action==='approve'&&cmd.single&&!cmd.match&&cmd.server&&cmd.ref==='abc'){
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
     p.setDefaultTimeout(15000)
     await p.waitForSelector('#state:text("已连接")')
     await p.click('[data-page=settings]')
     await p.click('[data-section=identity]')
     await p.waitForSelector('#primaryState:text("本机为主设备")')
     if(!restart)continue
     await p.click('[data-page=home]')
     await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].focus())
     await p.waitForFunction(()=>document.hasFocus())
     await p.click('#workspace [data-open=addDevice]')
     await p.getByText('允许加入',{exact:true}).click()
     await p.waitForSelector('.pair-block:has-text("已批准服务器")')
     await p.waitForSelector('.pair-block:has-text("PC2 已上线")',{timeout:15000})
     assert.equal(await p.locator('#pairReview[open],#identityPanel[open]').count(),0)
     assert.equal(await app.evaluate(()=>global.approvals),1)
   }finally{await app.close()}
 }
 console.log('Primary restart, no web session, single click server approval OK')
})().catch(e=>{console.error(e);process.exitCode=1})

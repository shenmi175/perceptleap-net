// Exercise real pointer and keyboard events with an unconfigured, isolated profile.
const {_electron}=require('playwright')
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/pair-review-ui-'))
 const src=path.resolve('desktop')
 fs.cpSync(src,profile,{recursive:true})
 fs.writeFileSync(path.join(profile,'package.json'),JSON.stringify({name:'review-test',main:'start.cjs'}))
 fs.writeFileSync(path.join(profile,'start.cjs'),`
   const src=${JSON.stringify(src)}
   delete require(src+'/site').server
   global.calls=0
   require(src+'/discovery').discover=async()=>{
     global.calls++
     throw Object.assign(Error('simulated'),{code:'ENOTFOUND'})
   }
   require('electron').dialog.showMessageBox=async()=>({response:0})
   require(src+'/main')
 `)
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),args:['--no-sandbox','--user-data-dir='+profile,profile]})
 try{
   const p=await app.firstWindow()
   p.setDefaultTimeout(10000)
   await p.setViewportSize({width:800,height:580})
   await p.waitForSelector('body.welcome #loginId')
   await p.bringToFront()
   await p.fill('#loginId','demo@vpn.sample.test')
   const language=async lang=>{
     await p.selectOption('#welcomeLanguage',lang)
     await p.waitForFunction(lang=>document.documentElement.lang===lang&&!document.querySelector('#welcomeLanguage').disabled,lang)
     assert.equal(await p.inputValue('#loginId'),'demo@vpn.sample.test')
     assert.equal(await app.evaluate(()=>global.calls),0)
   }
   await language('en')
   assert.equal(await p.getAttribute('#loginId','placeholder'),'Paste a code or enter user@domain')
   assert.equal(await p.innerText('#setup .primary'),'Continue to sign in')
   await p.click('#useServer')
   await p.fill('#networkHost','vpn.sample.test')
   await p.fill('#sitePin','1'.repeat(16))
   await language('zh-Hans')
   assert.equal(await p.inputValue('#sitePin'),'1'.repeat(16))
   await language('en')
   assert.equal(await p.inputValue('#networkHost'),'vpn.sample.test')
   assert.equal(await p.innerText('#setup .primary'),'Verify and sign in')
   assert.match(await p.innerText('#serverHint'),/public key fingerprint/)
   if(process.env.ISLET_UI_SHOTS)await p.screenshot({path:process.env.ISLET_UI_SHOTS+'/lang-first-server.png'})
   await p.click('#useServer')
   if(process.env.ISLET_UI_SHOTS)await p.screenshot({path:process.env.ISLET_UI_SHOTS+'/lang-first.png'})
   await language('zh-Hans')
   await p.fill('#loginId','isletlink://pair/vpn.sample.test/123456789/'+'a'.repeat(64)+'#ABCD6789')
   await p.waitForSelector('#loginId')
   assert.equal(await p.isVisible('#pairCode'),false)
   assert.equal(await p.isVisible('#pairReview'),false)
   assert.equal(await app.evaluate(()=>global.calls),0)
   const open=async()=>{
     await p.click('#setup .primary')
     await p.waitForSelector('#pairReview[open]')
     assert.equal(await p.textContent('#pairHost'),'https://vpn.sample.test')
     assert.equal(await p.evaluate(()=>document.activeElement.id),'pairBack')
   }
   await open()
   await p.keyboard.press('Escape')
   await p.waitForSelector('#setup [role=status]:text("已取消")')
   assert.equal(await app.evaluate(()=>global.calls),0)
   await open()
   await p.screenshot({path:profile+'/review.png'})
   await p.click('#pairAccept')
   await p.waitForSelector('#setup [role=status]:text("DNS")')
   assert.equal(await app.evaluate(()=>global.calls),1)
   console.log('Pair review Escape and mouse approval OK',profile)
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

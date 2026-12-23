const { _electron }=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/prefs-'))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'unavailable.sock')}})
 try{
  const p=await app.firstWindow()
  p.setDefaultTimeout(6000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.waitForSelector('#version',{state:'attached'})
  assert.equal(await p.title(),'IsletLink | 屿连')
  assert.equal(await p.locator('.brand').textContent(),'IsletLink | 屿连')
  assert.equal(await app.evaluate(({app})=>app.getPath('userData')),profile)
  await p.click('[data-page=settings]')
  await p.waitForSelector('#version:not(:empty)',{state:'attached'})
  await p.screenshot({path:path.join(profile,'settings.png')})
  await p.click('[data-section=support]');await p.click('#settings [data-open=about]')
  await p.waitForSelector('dialog[open]')
  await p.click('#close')
  await p.waitForSelector('dialog[open]',{state:'detached'})
  assert.equal(await p.locator('[data-page=admin],[data-open=approve]').count(),0)
  assert.ok((await p.evaluate(()=>network.call('list'))).error)
  await p.click('[data-section=servers]')
  assert.equal(await p.inputValue('#networkHost'),require('../config.example.json').network)
  assert.equal(await p.inputValue('#identityHost'),require('../config.example.json').identity)
  assert.equal(await p.isEditable('#networkHost'),false)
  assert.equal(await p.isVisible('#setup .primary'),false)
  await app.evaluate(({ipcMain})=>{
    ipcMain.removeHandler('net')
    ipcMain.handle('net',(_,op,input)=>{
      if(op!=='backup')return {}
      if(input.op==='check')return {ok:true,checked:true}
      return {ok:true,ready:false,enabled:false,used:512,keep:3,period:24,time:'04:30',points:[{at:1700000000,id:'1',size:512,source:'manual'}]}
    })
  })
  await p.click('#backupPanel [name=refresh]')
  await p.waitForSelector('#backupPanel [name=save]')
  assert.equal(await p.isChecked('#backupPanel [name=enabled]'),false)
  await p.click('#backupPanel [name=manual]')
  assert.match(await p.innerText('#backupPanel p'),/16/)
  await p.click('#backupPanel [name=points] button:first-of-type')
  await p.waitForFunction(()=>document.querySelector('#backupPanel p').textContent.includes('摘要一致'))
  assert.deepEqual(errors,[])
  console.log('Backup settings OK')

 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

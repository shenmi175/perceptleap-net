const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/recovery-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false}))
 const app=await _electron.launch({executablePath:process.env.ELECTRON,
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow()
   p.setDefaultTimeout(9000)
   await p.waitForSelector('#version:not(:empty)',{state:'attached'})
   await app.evaluate(({ipcMain})=>{
     let authorized=false
     const nodes=['laptop','desktop','old-desktop'].map((name,i)=>({id:String(i+1),nodeId:String(i+1),name,
       ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],current:i===0,online:i<2,note:'',seen:'2026-10-02T10:10:00Z'}))
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(e,op,c)=>{
       if(op==='status')return {state:globalThis.stopped?'Stopped':'Running',self:nodes[0],peers:nodes.slice(1),shared:globalThis.stopped?[]:[{nodeId:'4',name:'NAS',role:'shared',addresses:['100.64.0.4'],online:true}]}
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
   await p.waitForSelector('#manageHint button')
   assert.equal(await p.locator('#list .peer').count(),3)
   assert.equal(await p.locator('aside #account,aside [data-open=about],[data-page=devices]').count(),0)
   assert.equal(app.windows().length,1)
   await p.click('#manageHint button')
   await p.waitForSelector('#manageHint button',{state:'detached'})
   await p.click('#list .more')
   await p.waitForSelector('.device-actions')
   assert(await p.locator('.device-actions .danger').isEnabled())
   await p.click('#close')
   await p.waitForSelector('dialog',{state:'hidden'})
   await p.getByText('NAS',{exact:true}).click()
   assert.equal(await p.locator('.device-actions').count(),0)
   await p.click('#close')
   await p.waitForSelector('dialog',{state:'hidden'})
   await p.getByText('地址与 DNS',{exact:true}).click()
   assert.equal(await p.locator('.device-actions .danger').count(),0)
   await p.click('#close')
   await p.waitForSelector('dialog',{state:'hidden'})
   for(const [label,value] of [['编辑备注','旧电脑'],['修改名称','old-pc']]){
     await p.locator('#list .more').last().click()
     await p.getByText(label,{exact:true}).click()
     await p.fill('.device-form input',value)
     await p.click('.device-form button')
     await p.waitForSelector('#list >> text='+value)
   }
   await p.setViewportSize({width:800,height:580})
   assert(await p.locator('#list').evaluate(e=>e.scrollWidth<=e.clientWidth))
   await p.screenshot({path:profile+'/view.png'})
   await p.fill('#find','旧电脑')
   assert.equal(await p.locator('#list .peer').count(),1)
   await p.fill('#find','')
   await app.evaluate(()=>{globalThis.stopped=true})
   await p.click('#refresh')
   await p.waitForSelector('text=已断开')
   await p.selectOption('#filter','offline')
   assert.equal(await p.locator('#list .more').count(),1)
   await p.click('#list .more')
   await p.click('.device-actions .danger')
   await p.waitForSelector('text=未找到匹配设备')
   console.log('Device management UI OK',profile)
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

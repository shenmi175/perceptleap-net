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
       if(op==='status')return {state:globalThis.stopped?'Stopped':'Running',self:nodes[0],peers:nodes.slice(1),shared:globalThis.stopped?[]:[{nodeId:'4',name:'NAS',role:'storage',dns:'storage.example.test',ip:'100.64.0.4',addresses:['100.64.0.4'],online:true}]}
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
   await p.waitForSelector("#state.online")
   assert(await p.locator('#inspector').isHidden())
   await p.click('#workspace [data-open=invite]')
   await p.getByRole('button',{name:'Windows'}).click()
   await p.getByRole('button',{name:'下载安装包',exact:true}).click()
   await p.waitForSelector('#setupStatus:text("已保存")')
   assert.equal(await app.evaluate(()=>globalThis.requested),'win32')
   await p.click('#tabs [data-open=join]')
   assert.match(await p.locator("#content").innerText(),/本机已连接/)
   await p.click('#close')
   await p.locator('#list .rowname').last().click({button:'right'})
   assert.equal(await p.locator('#quick button').count(),2)
   await p.keyboard.press('Escape')
   await p.getByText('本机详情',{exact:true}).click()
   await p.waitForSelector('#info button.link')
   assert.equal(await p.locator('#list .peer').count(),3)
   assert.equal(await p.locator('aside #account,aside [data-open=about],[data-page=devices]').count(),0)
   assert.equal(app.windows().length,1)
   await p.click('#info button.link')
   await p.waitForSelector('#info .device-actions')
   await p.click('#list .more')
   await p.waitForSelector('#quick :text("删除设备")')
   await p.keyboard.press('Escape')
   await p.click('#list .ip')
   await p.waitForSelector('#list .ip.copied')
   assert(await p.locator('#toast').isHidden())
   await p.click('#list .rowname')
   await p.waitForSelector('.device-actions')
   assert(await p.locator('.danger-zone .danger').isEnabled())
   await p.locator('#list').getByText('NAS',{exact:true}).click()
   assert.equal(await p.locator('.device-actions').count(),0)
   await p.getByText('本机详情',{exact:true}).click()
   assert.equal(await p.locator('.danger-zone .danger').count(),0)
   for(const [label,value] of [['编辑备注','旧电脑'],['修改名称','old-pc']]){
     await p.locator('#list .rowname').last().click()
     await p.locator('#info').getByText(label,{exact:true}).click()
     await p.fill('.device-form input',value)
     await p.click('.device-form button')
     await p.waitForSelector('#list >> text='+value)
   }
   await p.click('#collapse')
   await p.setViewportSize({width:800,height:580})
   assert(await p.locator('#list').evaluate(e=>e.scrollWidth<=e.clientWidth))
   await p.screenshot({path:profile+'/view.png'})
   await p.fill('#find','旧电脑')
   assert.equal(await p.locator('#list .peer').count(),1)
   await p.click('#list .rowname')
   assert(await p.locator('.network-list').isHidden())
   await p.keyboard.press('Escape')
   assert.equal(await p.inputValue('#find'),'旧电脑')
   await p.fill('#find','')
   await app.evaluate(()=>{globalThis.stopped=true})
   await p.click('#refresh')
   await p.waitForSelector('text=已断开')
   await p.waitForSelector('#list .rowname')
   await p.selectOption('#filter','offline')
   assert.equal(await p.locator('#list .rowname').count(),1)
   await p.click('#list .rowname')
   await p.click('.danger-zone summary')
   await p.click('.danger-zone .danger')
   await p.waitForSelector('text=未找到匹配设备')
   console.log('Device management UI OK',profile)
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

// Isolated desktop smoke test. Only simulated data and a standalone runtime.
const {_electron}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/language-'))
 const file=path.join(profile,'preferences.json')
 const shots=process.env.ISLET_UI_SHOTS
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow(),errors=[]
   p.on('pageerror',e=>errors.push(e.message))
   p.setDefaultTimeout(10000)
   const ready=()=>p.waitForSelector('#version:not(:empty)',{state:'attached'})
   const visibleText=()=>p.locator('body').innerText()
   const shot=async name=>{
     if(shots)await p.screenshot({path:path.join(shots,'lang-'+name+'.png')})
   }
   const resize=async(w,h)=>{await app.evaluate(({BrowserWindow},[x,y])=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html')).setContentSize(x,y),[w,h]);await p.waitForTimeout(160); assert.equal(await p.evaluate(()=>innerWidth),w)}
   const set=async language=>{
     await p.selectOption('#language',language)
     await p.waitForFunction(lang=>document.documentElement.lang===lang&&!document.querySelector('#language').disabled,language)
     await p.waitForTimeout(80)
     assert.equal(JSON.parse(fs.readFileSync(file)).language,language)
   }
   await ready()
   assert.equal(await p.inputValue('#language'),'system')
   const initial=await p.evaluate(()=>document.documentElement.lang)
   if(process.env.ISLET_EXPECT_LANGUAGE)assert.equal(initial,process.env.ISLET_EXPECT_LANGUAGE)
   await p.click('[data-page=settings]')
   assert.ok(await p.evaluate(async()=>!!(await network.call('setting',{key:'language',enabled:'../../invalid'})).error))
   await p.evaluate(()=>{document.querySelector('#find').value='unchanged';window.sameDocument=true})
   for(const lang of ['zh-Hans','en','zh-Hans','en']){
     await set(lang)
     const english=lang==='en'
     assert.equal(await p.title(),english?'IsletLink':'IsletLink | 屿连')
     assert.equal(await p.textContent('[data-page=home]'),english?'My network':'我的网络')
     assert.equal(await p.getAttribute('#language','aria-label'),english?'Language':'语言')
     assert.equal(await p.evaluate(()=>window.sameDocument),true)
     assert.equal(await p.inputValue('#find'),'unchanged')
     assert.equal(await p.locator('#general .resetSettings').count(),1)
     assert.equal(await p.textContent('#general .resetSettings'),english?'Restore defaults…':'恢复默认…')
     assert.equal(await p.locator('[data-page=home] svg').count(),1)
   }
   await shot('general')
   await p.keyboard.press('Control+k')
   await p.fill('#commandQuery','language')
   await p.keyboard.press('Enter')
   await p.waitForFunction(()=>document.activeElement.id==='language')
   await p.reload()
   await ready()
   assert.equal(await p.inputValue('#language'),'en')
   assert.equal(await p.title(),'IsletLink')
   await p.click('[data-page=settings]')
   await p.click('[data-section=app]')
   await p.click('#uninstall')
   await p.waitForSelector('text=Development mode cannot remove the installed app.')
   await p.click('[data-section=general]')
   await p.selectOption('#language','system')
   await p.waitForFunction(lang=>document.documentElement.lang===lang&&!document.querySelector('#language').disabled,initial)
   await set('en')
   await p.selectOption('#theme','dark')
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='dark')
   await p.click('#miniOpen')
   const mini=await app.waitForEvent('window',{timeout:3000}).catch(()=>app.windows().find(w=>w!==p))
   assert(mini)
   await mini.waitForSelector('#query',{state:'attached'})
   assert.equal(await mini.title(),'IsletLink · Quick access')
   await mini.keyboard.press('Escape')
   await p.evaluate(()=>{
     // Simulate a background message without contacting a release endpoint.
     L.show(document.querySelector('#updateResult'),'events.update.ready',{version:'9.8.7'})
     document.querySelector('#layoutToggle').click()
   })
   await set('zh-Hans')
   assert.match(await p.textContent('#updateResult'),/9\.8\.7.*已下载/)
   assert.equal(await p.textContent('#layoutToggle'),await p.evaluate(()=>L('overview.list')))
   await mini.waitForFunction(()=>document.documentElement.lang==='zh-Hans')
   await set('en')
   await mini.waitForFunction(()=>document.documentElement.lang==='en')
   assert.equal(await p.textContent('#layoutToggle'),'List')
   assert.match(await p.textContent('#updateResult'),/9\.8\.7/)
   assert.doesNotMatch(await p.textContent('#updateResult'),/\p{Script=Han}/u)
   await p.evaluate(()=>document.querySelector('#layoutToggle').click())
   await app.evaluate(({ipcMain})=>{
     const nodes=['studio','workstation','tablet','nas'].map((name,i)=>({
       nodeId:String(i+1),id:String(i+1),name,os:['Linux','Windows','Android','Linux'][i],
       dns:name+'.mesh.example.com',ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],current:!i,
       path:i===1?'direct':i===3?'relay':'unknown',region:i===3?'SIN':'',route:i===1?'Direct':i===3?'Relay · SIN':'',
       online:i!==2,seen:1700000000000,revision:'demo'
     }))
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(e,op,c)=>{
       if(op==='status')return {account:'demo',state:'Running',siteId:'example',self:nodes[0],peers:nodes.slice(1,3),
         shared:[{...nodes[3],role:'server'}],magicDNS:true,dnsEnabled:true,
         automation:{agent:'0.36.0',sampleAt:Date.now(),live:true,diagnosis:{phase:'limited',issue:{code:'dns'},peer:'unanswered',relay:'limited'}},
         events:[{code:'issue.dns',at:Date.now(),severity:'error',event:'私网 DNS 配置异常'},{event:'节点 abcd1234 上线',at:Date.now()-4000}]}
       if(op==='devices')return {devices:nodes.slice(0,3),writable:true}
       if(op==='directory')return {ok:true,items:[{id:'1',to:'4',label:'Gallery',name:'nas',address:'https://nas.mesh.example.com/',proto:'https',online:true,port:443}]}
       if(op==='fleet')return {login:true}
       if(op==='backup')return {denied:true}
       if(op==='identitySessions')return {login:true}
       return {ok:true}
     })
   })
   await p.click('[data-page=home]')
   await p.click('#refresh')
   await p.waitForSelector('#state.online,#state.wait')
   await p.waitForSelector('.peer')
   const issues=[]
   async function layout(name){
     await p.waitForTimeout(180)
     await shot(name)
     const stats=await p.evaluate(()=>{
       const width=document.documentElement.clientWidth
       const visible=n=>!!n.offsetWidth&&!!n.offsetHeight&&n.closest(':not(dialog)')&&!n.closest('[hidden]')
       const outside=[...document.querySelectorAll('button:not(.rowname),select,input:not([type=checkbox])')].filter(visible).filter(n=>{
         const r=n.getBoundingClientRect()
         return r.left<-1||r.right>width+2
       }).map(n=>n.id||n.textContent.slice(0,35))
       const wide=[...document.querySelectorAll('.settings-body,#workspace,#overview,body,.appbar')].filter(visible).filter(n=>n.scrollWidth>n.clientWidth+3).map(n=>[n.id||n.className||n.tagName,n.scrollWidth,n.clientWidth])
       return {outside,wide}
     })
     if(stats.outside.length||stats.wide.length)issues.push({name,...stats})
     const visible=await visibleText()
     const untranslated=visible.split('\n').filter(t=>/\p{Script=Han}/u.test(t)&&t!=='简体中文')
     if(untranslated.length)issues.push({name,untranslated})
   }
   for(const [w,h] of [[1080,780],[736,600]]){
     await resize(w,h)
     await p.click('[data-page=home]')
     await layout('home-'+w)
     await p.click('.peer .rowname')
     await layout('details-'+w)
     await p.click('#collapse')
     await p.click('#servicesTab')
     await p.waitForSelector('.service-item')
     await layout('services-'+w)
     await p.click('#devicesTab')
     await p.click('[data-page=overview]')
     await layout('overview-'+w)
     assert.notEqual(await p.innerText('#trafficPeak'),await p.innerText('[data-i18n="overview.traffic"]'))
     await p.click('#healthOpen')
     await layout('health-'+w)
     await p.keyboard.press('Escape')
     await p.click('[data-page=settings]')
     for(const section of ['general','identity','servers','network','automation','support','app']){
       await p.click('[data-section='+section+']')
       await layout(section+'-'+w)
       if(section==='support'){
         await p.selectOption('#eventFilter','problem')
         assert.equal(await p.locator('#events li').count(),1)
         assert.match(await p.innerText('#events'),/Private DNS configuration error/)
       }
     }
   }
   if(issues.length)console.log(JSON.stringify(issues))
   assert.deepEqual(errors,[])
   assert.deepEqual(issues,[])
   console.log('Live switch, system fallback, persistence, mini window, search, filters, EN screens and responsive layouts OK')
 }finally{await app.close()}
})().catch(error=>{console.error(error);process.exitCode=1})

const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/overview-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false,theme:'dark'}))
 const app=await _electron.launch({executablePath:process.env.ELECTRON,
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow()
   p.setDefaultTimeout(9000)
   await p.waitForSelector('#version:not(:empty)',{state:'attached'})
   const errors=[]
   p.on('pageerror',error=>errors.push(error.message))
   await app.evaluate(({ipcMain})=>{
     const nodes=['studio','workstation','old-desktop','NAS'].map((name,i)=>({nodeId:String(i+1),name,
       os:i===1?'Windows':'Linux',dns:name+'.mesh.example.com',ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],
       path:i===1?'direct':i===3?'relay':'unknown',route:i===1?'直连':i===3?'中继 · SIN':'',
       online:i!==2,seen:1700000000000}))
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(e,op,c)=>{
       if(op==='status')return {account:'demo',siteId:'site',magicDNS:true,dnsEnabled:true,state:globalThis.stopped?'Stopped':'Running',
         self:nodes[0],peers:globalThis.many?Array.from({length:14},(_,i)=>({...nodes[1],nodeId:'id'+i,name:'long-name-of-workstation-number-'+i})):nodes.slice(1,3),shared:[{...nodes[3],role:'storage'}],traffic:[{id:'2',rx:12,tx:8}]}
       if(op==='testConnection')return {ms:15,sent:3,received:2}
       if(op==='setting')return {ok:true}
       if(op==='devices')return {login:true}
       throw Error(op)
     })
   })
   await p.click('[data-page=overview]')
   await p.waitForSelector('#branches .destination')
   assert.equal(await p.locator('#metrics strong').allTextContents().then(a=>a.join(',')),'2,1,1,1')
   await p.evaluate(()=>{
     const now=Date.now(),clock=Date.now
     let rx=0,tx=0
     try{
       for(let i=0;i<=15;i++){
         Date.now=()=>now-(15-i)*4000
         rx+=1000000*((i*13)%11)
         tx+=400000*((i*11)%7)
         overview.sample(data,[{id:'2',rx,tx}])
       }
       overview.draw()
     }finally{Date.now=clock}
   })
   await p.screenshot({path:profile+'/dark.png'})
   await p.click('[data-minutes="5"]')
   await p.focus('#plot')
   await p.keyboard.press('ArrowLeft')
   assert(await p.locator('#reading').isVisible())
   await p.click('#metrics [data-kind=relay]')
   assert.equal(await p.locator('.branch').count(),1)
   await p.click('.probe-cell button')
   await p.waitForSelector('.probe-cell :text("15 ms")')
   await p.click('.destination')
   await p.waitForSelector('#info h2:text("NAS")')
   await p.click('[data-page=settings]')
   await p.click('[data-section=general]')
   await p.selectOption('#theme','light')
   await p.waitForFunction(()=>document.documentElement.dataset.theme==='light')
   await p.setViewportSize({width:800,height:580})
   await p.click('[data-page=overview]')
   await p.selectOption('#pathFilter','all')
   await p.waitForSelector('.branch')
   await p.screenshot({path:profile+'/light.png'})
   for(const key of ['.appbar','#overview','#branches'])assert(await p.locator(key).evaluate(e=>e.scrollWidth<=e.clientWidth))
   await app.evaluate(()=>{globalThis.many=true})
   await p.click('#overviewRefresh')
   await p.waitForSelector('#pathPages')
   assert.equal(await p.locator('.branch').count(),5)
   await p.click('#nextPath')
   assert.equal(await p.locator('#pathIndex').textContent(),'2 / 3')
   assert(await p.locator('#branches').evaluate(e=>e.scrollWidth<=e.clientWidth))
   await app.evaluate(()=>{globalThis.stopped=true})
   await p.click('#overviewRefresh')
   await p.waitForSelector('#overviewState:text("已断开")')
   assert.equal(await p.locator('.branch').count(),0)
   assert.deepEqual(errors,[])
   console.log('Overview OK',profile)
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

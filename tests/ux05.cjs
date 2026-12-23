// A fresh, unbundled runtime with fake engine, management, IPC and clipboard.
const {_electron}=require('playwright')
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
async function main(){
 const executablePath=require('./electron-runtime')()
 const profile=fs.mkdtempSync(path.resolve('.cache/ux05-'))
 const output=process.env.UX_CAPTURE
 if(output)fs.mkdirSync(output,{recursive:true})
 const src=path.resolve('desktop')
 fs.cpSync(src,profile,{recursive:true})
 fs.writeFileSync(path.join(profile,'package.json'),JSON.stringify({name:'ux05-tests',version:'0.24.0',main:'fixture.cjs'}))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({theme:'dark',autoRefresh:false}))
 fs.writeFileSync(path.join(profile,'fixture.cjs'),`
 const src=${JSON.stringify(src)}
 const {clipboard}=require('electron')
 clipboard.writeText=text=>{globalThis.copied=text}
 const machines=['studio','workstation','NAS','mini-server','travel'].map((name,i)=>({
   nodeId:String(i+1),name,os:i===1?'Windows':'Linux',online:i!==4,ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],
   dns:name.toLowerCase()+'.mesh.example.com',path:i===3?'relay':i===4?'unknown':'direct',route:i===3?'中继 · SG':i===4?'':'直连'
 }))
 const snapshot={account:'demo',siteId:'lab',state:'Running',wantRunning:true,magicDNS:true,dnsEnabled:true,self:machines[0],peers:[machines[1],machines[4]],shared:[{...machines[2],role:'storage',path:'unknown',route:'',idle:true},{...machines[3],role:'app'}]}
 globalThis.fixture=snapshot
 require(src+'/engine').engine=()=>({status:async()=>snapshot,close(){},invalidate(){},action:async op=>{snapshot.state=op==='connect'?'Running':'Stopped'}})
 require(src+'/devices/client').management=()=>({handle:async()=>({devices:[]})})
 require(src+'/pairing').pairing=()=>({handle:async()=>({ok:true})})
 const now=Date.now()
 const points=Array.from({length:28},(_,i)=>({time:now-(27-i)*10000,ms:10+Math.round(Math.sin(i*.7)*4)+(i===12?16:0),received:i===12?2:3,sent:3,ip:machines[1].ip}))
 const traffic=Array.from({length:75},(_,i)=>({time:now-(74-i)*4000,down:300000+170000*Math.sin(i*.8)+500000*(i%6)/6,up:100000+70000*Math.sin(i*.62)}))
 const board={minutes:5,quality:{median:11,p95:28,jitter:4,loss:1.19,sent:84,count:2},labels:{abcd1234:'2'},lines:{}}
 const rates={}
 for(const [i,key] of ['','2','3','4','5'].entries()){
   const factor=[1,.5,.35,.15,0][i]
   const dots=traffic.map((r,j)=>({T:r.time,D:r.down*factor,U:r.up*factor,On:!i?3:i===4?0:1}))
   const probes=i>2?[]:points.map(p=>({...p,ms:p.ms+(i===2?14:0)}))
   board.lines[key]={dots,probes,quality:i<3?board.quality:{}}
   rates[key]={down:dots.at(-1).D,up:dots.at(-1).U}
 }
 require(src+'/background/agent').client=()=>({read:async()=>snapshot,history:()=>['节点 abcd1234 · 中继 → 直连','DNS 检查通过','DNS 检查通过','网络接口变化','本机在线','恢复采样'].map((event,i)=>({event,at:now-30000-i*500})),context(){},wake(){},lock(){},close(){},view:()=>({
   board,rates,lastPaths:{3:{ip:machines[2].ip,path:'direct'}},agent:'0.24.0',sampleAt:now,diagnosis:{phase:'clear',issue:{code:''},peer:'answered',relay:'active'},dns:{code:'ipv4',time:now},traffic,smart:true,
   samples:[{id:'2',points,quality:{time:now,ms:11,loss:1.19,sent:84,received:83}}]})})
 require(src+'/main')`)
 const app=await _electron.launch({executablePath,args:['--no-sandbox','--force-device-scale-factor='+(process.env.UX_SCALE||1),'--user-data-dir='+profile,profile],env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'fake.sock')}})
 try{
  const p=await app.firstWindow(),errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(6000)
  const shot=async(name,w=p)=>{
   await w.waitForTimeout(220)
   if(output)await w.screenshot({path:path.join(output,name+'.png')})
   const overflow=await w.evaluate(()=>[...document.querySelectorAll('.appbar,#workspace,.network-list,.filters,#inspector,#list,#overview,#branches,.quality,.traffic,#settings,.settings-body,#commands,body')].filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>[e.id||e.className,e.clientWidth,e.scrollWidth]))
   if(overflow.length)errors.push([name,overflow])
  }
  await p.waitForSelector('.peer[data-id="3"]')
  await shot('home')
  await p.focus('#find')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Enter')
  await p.waitForSelector('#inspector')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Control+k')
  await p.fill('#commandQuery','NAS')
  await shot('search')
  await p.keyboard.press('Control+Enter')
  await p.waitForFunction(()=>!document.querySelector('#commands').open)
  assert.equal(await app.evaluate(()=>globalThis.copied),'100.64.0.3')
  await p.click('#commandOpen');await p.fill('#commandQuery','NAS');await p.keyboard.press('Enter')
  await p.waitForSelector('#info h2:text("NAS")')
  await shot('detail')
  await p.click('[data-page=overview]')
  await p.waitForSelector('.branch')
  await shot('overview')
  await require('./ux06.cjs')(p,shot)
  await p.click('#layoutToggle');await shot('map')
  await p.click('#healthOpen');await shot('diagnosis');await p.click('#healthClose')
  await p.click('[data-page=settings]');await p.click('[data-section=network]')
  await shot('settings')
  await p.click('[data-section=general]')
  await p.selectOption('#theme','light')
  await p.waitForFunction(()=>document.documentElement.dataset.theme==='light')
  await shot('general')
  const opened=app.waitForEvent('window',{timeout:7000})
  await p.click('#miniOpen')
  const mini=await opened
  mini.on('pageerror',e=>errors.push(e.message))
  await mini.waitForSelector('.node',{timeout:5000})
  await shot('tray',mini)
  await mini.fill('#query','NAS')
  assert.equal(await mini.locator('#rows .node').count(),1)
  await mini.click('#rows .node');await mini.waitForSelector('#message:text("已复制 IP")',{timeout:3500})
  await mini.click('#switch')
  await p.waitForSelector('#state:text("已断开")',{state:'attached'})
  await p.click('#miniOpen')
  await mini.waitForSelector('#connection:text("已断开")',{timeout:5000})
  assert.equal(await mini.locator('.node').count(),0)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>!w.webContents.getURL().endsWith('/mini.html')).hide())
  await mini.click('#switch')
  assert.equal(await app.evaluate(()=>globalThis.fixture.state),'Running')
  assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().some(w=>w.isVisible())),false)
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>!w.webContents.getURL().endsWith('/mini.html')).show())
  await p.click('[data-page=home]')
  await p.waitForSelector('#state.online')
  for(const [width,height] of [[800,580],[720,520],[640,470],[1250,790]]){
   await p.setViewportSize({width,height})
   await p.click('[data-page=home]');await p.keyboard.press('Escape')
   await shot('home-'+width)
   await p.click('.peer[data-id="3"] .rowname');await shot('detail-'+width)
   await p.click('[data-page=overview]');await shot('map-'+width)
   await p.locator('#overview').evaluate(n=>n.scrollTop=0)
   const before=await p.locator('.paths').boundingBox()
   await p.click('#healthOpen')
   await p.waitForSelector('#healthDetails:popover-open')
   assert.deepEqual(await p.locator('.paths').boundingBox(),before)
   await p.click('#healthClose')
   assert.deepEqual(await p.locator('.paths').boundingBox(),before)
   await p.click('[data-page=settings]');await shot('settings-'+width)
  }
  await p.reload();await p.waitForSelector('.peer')
  assert.equal(await p.locator('#layoutToggle').getAttribute('aria-pressed'),'true')
  assert.deepEqual(errors,[])
  console.log('UX-05 commands, details, theme, tray actions, layout persistence and four window sizes OK')
 }finally{await app.close();fs.rmSync(profile,{recursive:true,force:true})}
}
main().catch(e=>{console.error(e);process.exitCode=1})

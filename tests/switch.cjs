const {_electron}=require('playwright')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/switch-test-'))
 fs.writeFileSync(profile+'/preferences.json',JSON.stringify({autoRefresh:false,theme:'dark'}))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--force-device-scale-factor=1.25','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
  const p=await app.firstWindow(),errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(6000)
  await p.waitForSelector('#version:not(:empty)',{state:'attached'})
  await app.evaluate(({ipcMain})=>{
   globalThis.mode='Running'
   ipcMain.removeHandler('net')
   ipcMain.handle('net',async(_,op)=>{
    if(op==='connect'||op==='disconnect'){
     await new Promise(r=>setTimeout(r,100))
     globalThis.mode=op==='connect'?'Starting':'Stopped'
    }
    if(op==='status')return {state:mode,stale:mode!=='Running',siteId:'site',account:'demo',
     self:{nodeId:'1',name:'Studio',os:'Windows',online:mode==='Running',ip:mode==='Running'?'100.64.0.1':''},
     peers:mode==='Running'?[{nodeId:'2',ip:'100.64.0.2',name:'Laptop',os:'Windows',path:'direct',route:'直连',online:true}]:[]}
    return {ok:true}
   })
  })
  await p.click('#refresh')
  await p.waitForSelector('#state.online')
  const capture=async name=>{
   if(!process.env.UX_CAPTURE)return
   fs.mkdirSync(process.env.UX_CAPTURE,{recursive:true})
   await p.screenshot({path:path.join(process.env.UX_CAPTURE,name+'.png')})
  }
  for(const width of [1040,720,640,510]){
   await p.setViewportSize({width,height:640})
   await p.evaluate(()=>{
    windows=true
    window.dims=()=>['#card','#toggle','.filters','#list'].flatMap(sel=>{
     const e=document.querySelector(sel),r=e.getBoundingClientRect()
     return [r.x,r.y,r.width,...(sel==='#list'?[]:[r.height])]
    })
    window.baseline=dims()
    window.jumps=[]
    window.tracking=true
    function frame(){
     if(!tracking)return
     const got=dims()
     if(JSON.stringify(got)!==JSON.stringify(baseline)&&jumps.length<4)jumps.push(got)
     requestAnimationFrame(frame)
    }
    frame()
   })
   await capture('running-'+width)
   await p.click('#toggle');await p.waitForSelector('#state:text("已断开")')
   await capture('stopped-'+width)
   await p.click('#toggle');await p.waitForSelector('#state:text("正在连接")')
   // The optimistic label is already visible while the mock connect call
   // is still pending. Wait for the engine's Starting state before advancing it.
   await p.waitForFunction(()=>!busy&&data.state==='Starting')
   await capture('starting-'+width)
   await app.evaluate(()=>{globalThis.mode='Running'})
   await p.click('#refresh');await p.waitForSelector('#state.online')
   const result=await p.evaluate(async()=>{
    const desc=document.querySelector('.peer small'),action=document.querySelector('#step .ip')
    const real=Date.now,now=real()
    const labels=[],tests=[]
    try{
     for(const age of [0,61000,62000]){
      Date.now=()=>now+age
      const event={time:age===62000?now+age:now,received:3,sent:3,ms:2,ip:'100.64.0.2'}
      await refresh({snapshot:{...data,events:[{event:'update',at:now+age}],automation:{samples:[{id:'2',points:[event]}]}}})
      await new Promise(r=>requestAnimationFrame(r))
      labels.push(desc.textContent)
      tests.push(!!overview.result(data.peers[0]))
     }
    }finally{Date.now=real}
    window.tracking=false
    return {stable:action===document.querySelector('#step .ip')&&desc===document.querySelector('.peer small'),labels,tests,jumps,baseline}
   })
   assert.deepEqual(result.jumps,[],JSON.stringify({width,result}))
   assert.equal(result.stable,true)
   assert.deepEqual(result.labels,Array(3).fill('Windows · 直连'))
   assert.deepEqual(result.tests,[true,false,true])
  }
  assert.deepEqual(errors,[])
  console.log('Frame-by-frame card, switch, toolbar, list and probe refresh OK')
 }finally{await app.close();fs.rmSync(profile,{force:true,recursive:true})}
})().catch(e=>{console.error(e);process.exitCode=1})

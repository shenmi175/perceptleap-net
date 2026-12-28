// Desktop interaction test; synthetic network, no production identity or socket.
const {_electron}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const L=require('../desktop/i18n')
const run=async language=>{
 L.use(language)
 const profile=fs.mkdtempSync(path.resolve('.cache/ux-services-'))
 const shots=process.env.ISLET_UI_SHOTS
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({language,autoRefresh:false,theme:'dark'}))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
  const p=await app.firstWindow(),errors=[]
  p.on('pageerror',e=>errors.push(e.stack))
  p.setDefaultTimeout(7500)
  await p.waitForSelector('#version:not(:empty)',{state:'attached'})
  await app.evaluate(({ipcMain})=>{
    const nodes=['studio','office-pc','android','design-mac'].map((name,i)=>({
      name,nodeId:String(i+1),id:String(i+1),ip:'100.64.0.'+(i+1),addresses:['100.64.0.'+(i+1)],
      dns:name+'.mesh.test',os:['Linux','Windows','Android','macOS'][i],online:i!==2,
      current:!i,note:'',revision:'r1'
    }))
    const nas={role:'server',nodeId:'5',ip:'100.64.0.5',name:'nas',addresses:['100.64.0.5'],dns:'nas.mesh.test',online:true}
    const services=[['家庭相册','https',443,'https://nas.mesh.test/'],['工作文档','https',8443,'https://office-pc.mesh.test:8443/docs/'],
      ['私网文件共享','tcp',445,'100.64.0.5:445'],['实验用数据服务','udp',18555,'100.64.0.5:18555']].map(([label,proto,port,address],i)=>({
      label,proto,port,address,id:String(i+1),to:i===1?'2':'5',name:i===1?'office-pc':'nas',online:true,ids:['1','3']
    }))
    const peers={mode:'account',rules:[{to:'2',ids:['1','3'],proto:'tcp',port:8443,group:'a'}]}
    const serverLinks=[]
    globalThis.calls=[]
    globalThis.dropped=false
    ipcMain.removeHandler('net')
    ipcMain.handle('net',(e,op,c)=>{
      const current=nodes.filter(n=>!globalThis.dropped||n.id!=='2')
      if(op==='status')return {state:'Running',account:'test',siteId:'site',self:current[0],peers:current.slice(1),shared:[nas],suffix:'mesh.test',magicDNS:true,dnsEnabled:true}
      if(op==='devices'&&c.action==='list')return {writable:false,recovery:true,devices:current}
      if(op==='directory'){
        globalThis.calls.push(c)
        if(c.op==='list')return {ok:true,items:services}
        if(c.op==='check')return {ok:true,code:'trusted',expires:Date.now()+86400000}
      }
      if(op==='devices'&&c.action==='lost'){globalThis.dropped=true;return {ok:true}}
      if(op==='fleet'){
        if(c.op==='events')return {ok:true,items:['lost','peer','approved','publish'].map((event,i)=>({
           event,kind:['device','access','pairing','service'][i],mine:true,detail:i===1?{port:443,proto:'tcp',count:2}:{},node:'2',at:Date.now()-i*650000,result:i===1?'partial':'ok'
        }))}
        if(c.op!=='list')globalThis.calls.push(c)
        if(c.op==='serverLink'){
          if(c.remove)serverLinks.splice(0)
          else serverLinks.push(c)
        }
        if(c.op==='peer')peers.rules.push(c)
        if(c.op==='mode')peers.mode=c.mode
        if(c.op==='publish')services.push({...c,id:'6',name:'nas',address:'https://nas.mesh.test/',ids:[]})
        return {ok:true,revision:'r1',peers,services,serverLinks,groups:[{id:'a',label:'日常设备',ids:['1','3'],rules:[]}],mine:['1','2','3'],canInherit:true,
         devices:nodes.map(n=>({...n,ips:n.addresses,accountIndex:n.id==='4'?2:1})),servers:[{...nas,display:nas.name,ips:nas.addresses,native:false,fresh:true,seen:Date.now(),
         services:[{port:443,target:'islet-gateway:8443',tcp:'connected',ids:['1','3']}],outbound:[]},
         {nodeId:'6',name:'edge',display:'edge',ips:['100.64.0.6'],native:true,online:true,fresh:true,seen:Date.now(),services:[],outbound:[]}]}
      }
      if(op==='identitySessions')return {login:true}
      return {ok:true}
    })
  })
  const resize=async(width,height=680)=>{
    await app.evaluate(({BrowserWindow},v)=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/index.html')).setContentSize(...v),[width,height])
    await p.waitForTimeout(250)
  }
  const shot=async name=>{
    if(shots)await p.screenshot({path:path.join(shots,(language==='en'?'en-':'')+name+'.png')})
    const overflow=await p.evaluate(()=>[...document.querySelectorAll('.appbar,.network-list,.filters,.service-item,dialog[open],#content,#fleetEditor,.fleet-controls')]
      .filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+1).map(el=>el.id||el.className))
    assert.deepEqual(overflow,[],name)
  }
  const click=key=>p.getByRole('button',{name:L(key),exact:true}).first().click()
  await resize(1024)
  await p.click('#refresh')
  await p.waitForSelector('#accessMatrix')
  await shot('devices')
  await p.click('#servicesTab')
  await p.waitForSelector('.service-item')
  assert.equal(await p.locator('.service-item').count(),4)
  await click('services.verifyCertificate')
  await p.waitForSelector('.service-status:has-text("'+L("services.trusted",{date:""}).split("\n")[0]+'")')
  await click('common.open')
  assert.equal(await app.evaluate(()=>globalThis.calls.at(-1).op),'open')
  await p.fill('#serviceSearch','实验')
  assert.equal(await p.locator('.service-item button').count(),1)
  await p.fill('#serviceSearch','')
  await p.waitForTimeout(50)
  await shot('services')
  await p.click('#catalogAdmin')
  await shot('manage')
  await click('services.register')
  await p.getByLabel(L('services.name'),{exact:true}).fill('资源库')
  await p.selectOption('[aria-label="'+L('services.device')+'"]','5')
  await p.getByLabel(L('services.path'),{exact:true}).fill('/wiki')
  await shot('service-create')
  await click('services.save')
  await p.waitForSelector('.catalog-record:has-text("资源库")')
  await p.click('#close')
  await p.click('#accessMatrix')
  await shot('policy')
  await click('policy.add')
  await p.selectOption('[aria-label="'+L('policy.target')+'"]','4')
  await p.getByLabel(L('policy.port'),{exact:true}).fill('8080')
  await p.check('.fleet-devices input[value="2"]')
  await shot('policy-create')
  await click('policy.saveDraft')
  await p.waitForSelector('.access-grid:has-text("8080")')
  assert.equal(await app.evaluate(()=>globalThis.calls.find(v=>v.op==='peer').cross),1)
  await click('policy.enableRules')
  await p.waitForSelector('.access-mode:has-text("'+L("policy.rulesOnly")+'")')
  await shot('restricted')
  await click('common.server')
  await click('policy.addServerRule')
  await p.waitForSelector('[aria-label="'+L('policy.mapped')+'"]')
  assert(await p.getByLabel(L('policy.transport'),{exact:true}).isDisabled())
  await shot('between')
  await click('policy.addGrant')
  await p.waitForSelector('#fleetEditor:has-text("edge → nas · TCP 443")')
  await click('common.revoke')
  await p.waitForSelector('#fleetEditor:has-text("'+L("policy.links",{count:0})+'")')
  await click('policy.groups')
  await p.click('button:has-text("日常设备")')
  await p.waitForSelector('#fleetEditor:has-text("8443")')
  await p.click('#close')
  await p.evaluate(async()=>{
    document.documentElement.style.colorScheme='light'
    // Let color transitions finish before checking smaller light windows.
    await new Promise(requestAnimationFrame)
    await Promise.allSettled(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
  })
  for(const width of [630,800,920,1200]){
    await resize(width,640)
    await shot('services-'+width)
  }
  await resize(760)
  await p.click('#devicesTab')
  await p.click('.peer[data-id="2"] .rowname')
  await p.waitForSelector('#info button:has-text("'+L("devices.lost")+'")')
  await shot('recovery')
  await click('devices.lost')
  await p.waitForSelector('#lossResult')
  assert.equal(await p.locator('.peer[data-id="2"]').count(),0)
  await click('devices.checkSession')
  await p.click('#securityEvents')
  await p.waitForSelector('.audit-record')
  assert.match(await p.innerText('.audit-rows'),language==='en'?/2 devices/:/2 台设备/)
  await shot('events')
  await p.selectOption('[aria-label="'+L('audit.type')+'"]','access')
  assert.deepEqual(errors,[])
  console.log(language,'Service directory, TLS, filters, app registration, peer matrix, loss from secondary, audit and responsive layouts OK')
 }finally{await app.close();fs.rmSync(profile,{recursive:true,force:true})}
}
run('zh-Hans').then(()=>run('en')).catch(e=>{console.error(e);process.exitCode=1})

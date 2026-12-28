const {_electron}=require('playwright')
const path=require('node:path')
const fs=require('node:fs')
const assert=require('node:assert/strict')
;(async()=>{
 const profile=fs.mkdtempSync(path.resolve('.cache/desktop-ux-'))
 fs.writeFileSync(path.join(profile,'preferences.json'),JSON.stringify({autoRefresh:false,theme:'dark'}))
 const app=await _electron.launch({executablePath:require('./electron-runtime')(),
   args:['--no-sandbox','--user-data-dir='+profile,path.resolve('desktop')],
   env:{...process.env,PLNET_TEST_SOCKET:path.join(profile,'missing.sock')}})
 try{
   const p=await app.firstWindow()
   p.setDefaultTimeout(9000)
   await p.waitForSelector('#version:not(:empty)',{state:'attached'})
   const errors=[]
   p.on('pageerror',error=>errors.push(error.stack))
   await app.evaluate(({ipcMain})=>{
     ipcMain.removeHandler('net')
     ipcMain.handle('net',(e,op,c)=>{
       if(op==='pair'&&c.op==='reserve'){globalThis.auto=c.target;return {error:'模拟配对'}}
       if(op==='pair'&&c.op==='issue')return {ok:true,group:'net.test/ABCD-EFGH-2345',target:'123456789@net.test',invite:'test',until:Date.now()+300000}
       if(op==='watchPair'&&c.followServer&&c.invite==='test'){
         setTimeout(()=>e.sender.send('pair-state',{id:c.id,result:{ok:true,state:'starting'}}),150)
         setTimeout(()=>e.sender.send('pair-state',{id:c.id,result:{ok:true,state:'online',nodeId:'16',name:'test-one'}}),750)
         return true
       }
       if(op==='watchPair')setTimeout(()=>e.sender.send('pair-state',{id:c.id,result:{ok:true,state:'requested',ref:'new',name:'test-one',os:'server',routes:'443=web:8443'}}),500)
       if(op==='pair'&&c.op==='approve')globalThis.server=c.server&&c.ref==='new'&&!c.match
       if(op==='status'&&globalThis.guest)return {state:'NeedsLogin',peers:[],shared:[]}
       if(op==='status')return {account:'test',state:'Running',siteId:'site',self:{nodeId:'1',online:true,name:'local',ip:'100.64.0.1',addresses:['100.64.0.1']},peers:[],shared:[{role:'server',nodeId:'3',name:'cloud-one',online:true,ip:'100.64.0.3',addresses:['100.64.0.3']}]}
       if(op==='benchmark'&&c.nodeId==='3')return {code:'ok',mtu:1280,up:1048576,down:2097152,time:Date.now(),path:'direct'}
       if(op==='watchPort'){globalThis.monitor=c.port;return {ok:true}}
       if(op==='devices')return {devices:[]}
       if(op==='fleet'){
        if(c.op!=='list')globalThis.fleetCommand=c
        if(c.op==='remove')globalThis.retiring=!globalThis.retiring
        if(globalThis.retiring)return {ok:true,groups:[],devices:[],mine:[],servers:[{name:'cloud-one',display:'cloud-one',removing:true,locked:true,retireId:'3',ips:[],services:[],outbound:[]}]}
        if(c.op==='grant'){globalThis.granted=c.ids;globalThis.port=c.port}
        return {ok:true,groups:[{id:'a',label:'开发',ids:['1'],rules:[]}],mine:['1'],canInherit:true,devices:[{name:'studio',id:'1',ips:['100.64.0.1']}],
         servers:[{nodeId:'3',name:'cloud-one',online:true,ips:['100.64.0.3'],fresh:true,seen:Date.now(),
          display:'cloud-one',outbound:[],native:!!globalThis.native,services:globalThis.native?[]:[{port:443,target:'web:8443',tcp:'connected',ids:globalThis.granted||[]},{port:8080,target:'api:8000',tcp:'refused',ids:[]}]}]}
       }
       return {ok:true}
     })
   })
   assert.equal(await p.locator('[data-page=fleet]').count(),0)
   await p.click('#refresh')
   await p.waitForSelector('.peer:has-text("2 个服务"),.peer:has-text("服务异常")')
   assert.equal(await p.locator('.peer[data-id="3"]').count(),1)
   await p.click('#accessMatrix')
   assert.equal(await p.locator('.access-grid tr').count(),3)
   await p.getByText('新建分组',{exact:true}).click()
   await p.fill('#fleetEditor input[placeholder=分组名称]','测试')
   await p.check('.fleet-devices input')
   await p.getByText('保存分组',{exact:true}).click()
   await p.waitForSelector('.access-grid')
   assert.equal(await app.evaluate(()=>globalThis.fleetCommand.op),'group')
   await p.click('#close')
   await p.click('.peer[data-id="3"] .rowname')
   await p.click('.fleet-route button')
   await p.check('.fleet-devices input')
   await p.click('#fleetEditor .primary')
   await p.waitForSelector('.fleet-route button:has-text("1 台")')
   for(const width of [1040,760,620]){
    await app.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setSize(width,680),width)
    await p.waitForTimeout(220)
    assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll('.appbar,.fleet-services,.fleet-route')].filter(el=>el.scrollWidth>el.clientWidth+1).map(x=>x.className||x.id)),[])
   }
   await p.click('#collapse')
   await app.evaluate(()=>{globalThis.native=true})
   await p.click('#refresh')
   await p.waitForSelector('.peer:has-text("原生网卡")')
   await p.click('.peer[data-id="3"] .rowname')
   await p.click('#networkChecks summary')
   await p.fill('#servicePort','443')
   await p.click('#watchPort')
   assert.equal(await app.evaluate(()=>globalThis.monitor),443)
   await p.click('#benchRun')
   await p.waitForSelector('#benchResult:has-text("1280 B")')
   assert.match(await p.innerText('#benchResult'),/1.00 MiB.*2.00 MiB/)
   await p.click('#networkChecks summary')
   await p.getByText('授权端口',{exact:true}).click()
   await p.fill('#fleetEditor input[type=number]','22')
   await p.check('.fleet-devices input')
   await p.click('#fleetEditor .primary')
   await p.waitForSelector('#fleetEditor',{state:'detached'})
   assert.equal(await app.evaluate(()=>globalThis.port),22)
   async function submit(label,action){
    await p.locator('.fleet-services').getByText(label,{exact:true}).click()
    await action()
    await p.click('#fleetEditor .primary')
    await p.waitForSelector('#fleetEditor',{state:'detached'})
    return app.evaluate(()=>globalThis.fleetCommand)
   }
   const account=await submit('授权端口',async()=>{
    await p.fill('#fleetEditor input[type=number]','22')
    await p.check('#fleetEditor > label input')
   })
   assert.equal(account.account,true);assert.deepEqual(account.ids,[])
   const udp=await submit('授权端口',async()=>{
    await p.selectOption('[aria-label=传输协议]','udp')
    await p.fill('#fleetEditor input[type=number]','53')
    await p.selectOption('[aria-label=授权分组]','a')
   })
   assert.equal(udp.proto,'udp');assert.equal(udp.group,'a');assert.deepEqual(udp.ids,[])
   const reverse=await submit('授权反向访问',async()=>{
    await p.fill('#fleetEditor input[type=number]','443')
    await p.check('.fleet-devices input')
   })
   assert.equal(reverse.reverse,true);assert.equal(reverse.account,false)
   assert.equal((await submit('改名',()=>p.fill('#fleetEditor input','new-host'))).value,'new-host')
   assert.equal((await submit('备注',()=>p.fill('#fleetEditor input','新加坡'))).value,'新加坡')
   await p.locator('.fleet-actions .danger').click()
   await p.waitForFunction(()=>!document.querySelector('#fleetEditor'))
   assert.equal((await app.evaluate(()=>globalThis.fleetCommand)).op,'remove')
   await p.waitForSelector('.peer[data-id="pending-cloud-one"] .rowname')
   assert.equal(await p.locator('.peer[data-id="3"]').count(),0)
   await p.click('.peer[data-id="pending-cloud-one"] .rowname')
   await p.getByRole('button',{name:'继续移除',exact:true}).click()
   await p.waitForSelector('.peer[data-id="pending-cloud-one"]',{state:'detached'})
   assert.equal((await app.evaluate(()=>globalThis.fleetCommand)).nodeId,'3')
   if(await p.locator('#collapse').isVisible())await p.click('#collapse')
   await p.click('[data-open=addDevice]')
   assert.equal(await p.locator('#content button:has-text("Docker")').count(),0)
   assert.equal(await p.locator('#joinKind').count(),0)
   await p.waitForSelector('.group-code:text("net.test/ABCD-EFGH-2345")')
   await p.waitForSelector('.pair-block:has-text("Docker 服务器")')
   assert.equal(await p.locator('#content input').count(),0)
   await p.getByText('允许加入',{exact:true}).click()
   await p.waitForSelector('.pair-block:has-text("已批准服务器")')
   assert(await app.evaluate(()=>globalThis.server))
   await p.waitForSelector('.pair-block:has-text("test-one 已上线")')
   assert.equal(await p.textContent('.pair-stages [aria-current=step]'),'已上线')
   await p.click('#close')
   await app.evaluate(()=>{globalThis.guest=true})
   await p.click('#refresh')
   await p.getByRole('button',{name:'加入网络',exact:true}).click()
   assert(await p.getByText('登录并注册设备',{exact:true}).isVisible())
   await p.fill('#content input','net.test/ABCD-EFGH-2345')
   await p.waitForSelector('.feedback:has-text("模拟配对")')
   assert.equal(await app.evaluate(()=>globalThis.auto),'net.test/ABCD-EFGH-2345')
   assert.deepEqual(errors,[])
   console.log('Fleet navigation, grants, setup and layout OK')
 }finally{await app.close()}
})().catch(e=>{console.error(e);process.exitCode=1})

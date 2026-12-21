const test=require('node:test')
const assert=require('node:assert/strict')
const {access,destination}=require('../desktop/devices/access')
const {report,startup}=require('../desktop/desktop-tools')
const os=require('node:os'),fs=require('node:fs'),path=require('node:path')
const node={ip:'100.64.0.2',addresses:['100.64.0.2'],nodeId:'2',online:true,role:'storage'}
const state={state:'Running',siteId:'site',self:{nodeId:'1',addresses:['100.64.0.1'],online:true},shared:[node],peers:[]}
const ref={siteId:'site',owner:'1',nodeId:'2',ip:node.ip,kind:'storage'}
test('device access only uses fresh matching mesh addresses and known service kinds',async()=>{
 assert.equal(destination(state,ref,'win32'),'\\\\100.64.0.2')
 assert.equal(destination(state,ref,'linux'),'smb://100.64.0.2/')
 for(const delta of [{siteId:'other'},{nodeId:'1'},{owner:'4'},{kind:'web'},{ip:'100.64.0.3'}])
   assert.equal(destination(state,{...ref,...delta}),undefined)
 for(const delta of [{state:'Stopped'},{stale:true},{peers:[node]},{shared:[{...node,online:false}]}])
   assert.equal(destination({...state,...delta},ref),undefined)
 for(const ip of ['127.0.0.1','192.168.0.1','100.64.0.1','100.64.0.2/evil','100.128.0.1'])
   assert.equal(destination({...state,shared:[{...node,ip,addresses:[ip]}]},{...ref,ip}),undefined)
 assert.equal(destination({...state,shared:[{...node,role:'app'}]},{...ref,kind:'web'}),'https://100.64.0.2/')
 assert.equal(destination({...state,shared:[],peers:[{...node,role:null,os:'Windows'}]},{...ref,kind:'rdp'}),'rdp://100.64.0.2')
 let calls=0
 const net={status:async()=>++calls===1?state:{...state,stale:true}}
 assert.ok((await access(ref,net,async()=>true,{})).error)
 assert.equal(calls,2)
 assert.ok((await access(ref,{status:async()=>state},async()=>false,{})).cancel)
})
test('diagnostics exports aggregate fields only',()=>{
 const result=report({...state,account:'sensitive',auth:'sensitive'},'0.18.0',[{event:'sensitive'}])
 assert.equal(result.devices,1)
 assert.equal(result.recoveryEvents,1)
 assert.doesNotMatch(JSON.stringify(result),/100\.64|sensitive|site|storage/)
})
test('Linux login launch only manages its own file',{skip:process.platform!=='linux'},t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'islet-autostart-'))
 const env=process.env.XDG_CONFIG_HOME
 process.env.XDG_CONFIG_HOME=root
 t.after(()=>{if(env===undefined)delete process.env.XDG_CONFIG_HOME;else process.env.XDG_CONFIG_HOME=env;fs.rmSync(root,{recursive:true,force:true})})
 const app={isPackaged:true}
 assert.equal(startup(app),false)
 assert.equal(startup(app,true),true)
 assert.equal(startup(app),true)
 assert.equal(startup(app,false),false)
 fs.writeFileSync(path.join(root,'autostart/isletlink-desktop.desktop'),'other')
 assert.throws(()=>startup(app,false))
})

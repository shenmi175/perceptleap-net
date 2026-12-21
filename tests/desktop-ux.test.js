const test=require('node:test')
const assert=require('node:assert/strict')
const {report,startup}=require('../desktop/desktop-tools')
const os=require('node:os'),fs=require('node:fs'),path=require('node:path')
const node={ip:'100.64.0.2',addresses:['100.64.0.2'],nodeId:'2',online:true,role:'storage'}
const state={state:'Running',siteId:'site',self:{nodeId:'1',addresses:['100.64.0.1'],online:true},shared:[node],peers:[]}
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

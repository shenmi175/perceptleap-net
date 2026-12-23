const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {restored,placement,compact}=require('../desktop/shell/window')
test('tray fits a secondary display with a negative origin and bottom taskbar',()=>{
 const area={x:-1280,y:0,width:1280,height:720}
 assert.deepEqual(placement(area,{x:-10,y:720,width:10,height:35}),{x:-352,y:278,width:352,height:434})
 assert.deepEqual(placement({...area,width:320,height:380},{x:-1280,y:0,width:10,height:10}),{x:-1280,y:0,width:320,height:380})
})
test('restore handles a removed monitor and a damaged file',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'islet-window-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const file=path.join(dir,'window.json')
 const display={workArea:{x:0,y:32,width:900,height:614}}
 const screen={getPrimaryDisplay:()=>display,getDisplayMatching:()=>display}
 fs.writeFileSync(file,JSON.stringify({x:2000,y:-50,width:1600,height:1200,maximized:true}))
 const v=restored(screen,file)
 assert.equal(v.maximized,true)
 assert.deepEqual(v.bounds,{...display.workArea,minWidth:720,minHeight:520})
 fs.writeFileSync(file,'{')
 assert.equal(restored(screen,file).bounds.width,900)
})
test('mini view excludes credentials and disconnected devices',()=>{
 const self={ip:'100.64.1.1',nodeId:'1',note:'private'}
 const snapshot={state:'Running',account:'private',self,peers:[{...self,online:false}],shared:[{...self,online:true}]}
 assert.equal(compact(snapshot).rows[0].online,true)
 assert.equal(JSON.stringify(compact(snapshot)).includes('private'),false)
 const stopped=compact({...snapshot,state:'Stopped'})
 assert.equal(stopped.self,null)
 assert.deepEqual(stopped.rows,[])
})

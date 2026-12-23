const fs=require('node:fs')
const path=require('node:path')
function startup(app,enabled){
 if(!app.isPackaged)return false
 if(process.platform==='win32'){
   const opts={path:process.execPath,name:'IsletLink'}
   if(enabled===undefined&&app.getLoginItemSettings(opts).openAtLogin)return true
   opts.args=['--autostart']
   if(enabled!==undefined)app.setLoginItemSettings({...opts,openAtLogin:enabled})
   return app.getLoginItemSettings(opts).openAtLogin
 }
 const dir=path.join(process.env.XDG_CONFIG_HOME||path.join(app.getPath('home'),'.config'),'autostart')
 const file=path.join(dir,'isletlink-desktop.desktop')
 const text='[Desktop Entry]\nName=IsletLink\nType=Application\nTryExec=/opt/perceptleap-net/launch\nExec=/opt/perceptleap-net/launch\n'
 const launch=text.trimEnd()+' --autostart\n'
 const present=fs.existsSync(file)
 const owned=present&&fs.lstatSync(file).isFile()&&[text,launch].includes(fs.readFileSync(file,'utf8'))
 if(enabled===undefined)return owned
 if(enabled&&owned&&fs.readFileSync(file,'utf8')===text)fs.writeFileSync(file,launch)
 else if(enabled&&!present){
   fs.mkdirSync(dir,{recursive:true,mode:0o700})
   fs.writeFileSync(file,launch,{mode:0o600,flag:'wx'})
 }else if(!enabled&&owned)fs.unlinkSync(file)
 else if(present&&!owned)throw Error('Different startup entry')
 return enabled
}

function badge(image,nativeImage,s){
 const icon=image.resize({width:32,height:32})
 const pixels=icon.toBitmap()
 const healthy=s.state==='Running'&&s.self?.online!==false&&!s.stale&&!s.hasWarnings
 const color=healthy?[125,215,38]:s.state==='Stopped'?[150,139,127]:[44,179,255]
 for(let y=15;y<32;y++)for(let x=15;x<32;x++){
   const r=Math.hypot(x-24,y-24)
   if(r<8)pixels.set([...(r<6?color:[32,29,26]),255],(y*32+x)*4)
 }
 return nativeImage.createFromBitmap(pixels,{width:32,height:32})
}
function report(s,version,events,meta={}){
 const d=meta.diagnosis||{}
 const allow=(value,list)=>list.includes(value)?value:'unknown'
 const count=n=>Number.isSafeInteger(n)&&n>=0?n:0
 const health={phase:allow(d.phase,['checking','repairing','limited','clear']),
   issue:allow(d.issue?.code,['','resolver','dns','missing','partial','conflict','offline','control','relay','expired','engine','route','firewall']),
   dns:allow(meta.dns?.code,['ok','ipv4','ipv6','missing','partial','conflict','disabled']),
   attempts:count(d.issue?.attempts),recoveryRequests:count(meta.service?.recoveries)}
 const nodes=[...s.peers||[],...s.shared||[]]
 return {version,health,platform:process.platform,state:['Running','Starting','NeedsLogin','Stopped','NoState','NeedsMachineAuth'].includes(s.state)?s.state:'Unknown',
   stale:!!s.stale,warnings:!!s.hasWarnings,dns:!!s.dnsEnabled,devices:nodes.length,online:nodes.filter(n=>n.online).length,
   direct:nodes.filter(n=>n.path==='direct').length,relay:nodes.filter(n=>n.path==='relay').length,recoveryEvents:events.length}
}
function startupEnabled(app){try{return startup(app)}catch{return false}}
module.exports={startup,startupEnabled,badge,report}

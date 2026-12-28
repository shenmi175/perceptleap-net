const {trayStatus}=require('../tray')
const fs=require('node:fs')
const path=require('node:path')
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(n,hi))
function fit(area,width,height,x,y){
 width=Math.min(area.width,width)
 height=Math.min(area.height,height)
 return {width,height,x:clamp(x,area.x,area.x+area.width-width),y:clamp(y,area.y,area.y+area.height-height)}
}
function restored(screen,file){
 const primary=screen.getPrimaryDisplay().workArea
 const min={minWidth:Math.min(720,primary.width),minHeight:Math.min(520,primary.height)}
 try{
   const {width,height,x,y,maximized}=JSON.parse(fs.readFileSync(file,'utf8'))
   if([width,height,x,y].every(v=>Number.isSafeInteger(v)&&Math.abs(v)<100000)&&width>0&&height>0){
     const area=screen.getDisplayMatching({width,height,x,y}).workArea
     return {bounds:{...min,...fit(area,Math.max(min.minWidth,width),Math.max(min.minHeight,height),x,y)},maximized:maximized===true}
   }
 }catch{}
 return {bounds:{...min,width:Math.min(1040,primary.width),height:Math.min(728,primary.height)}}
}
function remember(win,file,maximized){
 let timer
 function save(){
   clearTimeout(timer)
   if(win.isDestroyed()||win.isMinimized()||win.isFullScreen())return
   const value={...win.getNormalBounds(),maximized:win.isMaximized()}
   try{fs.writeFileSync(file,JSON.stringify(value),{mode:0o600})}catch{}
 }
 if(maximized)win.maximize()
 for(const event of ['resize','move','maximize','unmaximize'])win.on(event,()=>{clearTimeout(timer);timer=setTimeout(save,350)})
 win.on('close',save)
 win.on('closed',()=>clearTimeout(timer))
}
function placement(area,anchor){
 const width=352,height=434,gap=8
 const x=Math.round(anchor.x+(anchor.width-width)/2)
 const below=anchor.y+anchor.height+gap
 const y=below+height<=area.y+area.height?below:anchor.y-height-gap
 return fit(area,width,height,x,y)
}
function compact(s){
 const on=s.state==='Running'
 const rows=on?[...s.peers||[],...s.shared||[]].filter(n=>n.ip&&n.nodeId)
   .sort((a,b)=>Number(!!b.online)-Number(!!a.online)):[]
 const trim=n=>({id:n.nodeId,name:n.name,ip:n.ip,online:n.online})
 return {state:s.state,label:trayStatus(s),site:s.siteId,owner:s.self?.nodeId,
   self:on&&s.self?trim(s.self):null,rows:rows.map(trim)}
}
function flyout({electron,tray,read,act,locked}){
 const {BrowserWindow,screen,ipcMain}=electron
 let panel,pending=false,last=''
 function send(s){
   if(!panel?.isVisible()||locked())return
   const view=compact(s),key=JSON.stringify(view)
   if(key!==last){last=key;panel.webContents.send('mini-state',view)}
 }
 function hide(){
   if(!panel||panel.isDestroyed()||!panel.isVisible())return
   panel.hide()
   panel.webContents.send('mini-state',compact({}))
   last=''
 }
 async function toggle(){
   if(locked()||pending)return
   if(panel?.isVisible()){hide();return}
   pending=true
   try{
     if(!panel){
       panel=new BrowserWindow({width:352,height:434,show:false,frame:false,resizable:false,skipTaskbar:true,
         alwaysOnTop:true,autoHideMenuBar:true,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'mini-preload.js')}})
       panel.webContents.setWindowOpenHandler(()=>({action:'deny'}))
       panel.webContents.on('will-navigate',e=>e.preventDefault())
       panel.on('blur',hide)
       panel.on('closed',()=>{panel=null})
       await panel.loadFile(path.join(__dirname,'mini.html'))
     }
     const s=await read().catch(()=>({}))
     if(!panel||locked())return
     let anchor=tray.getBounds?.()||{}
     if(!anchor.width||!anchor.height)anchor={...screen.getCursorScreenPoint(),width:0,height:0}
     panel.setBounds(placement(screen.getDisplayMatching(anchor).workArea,anchor))
     last=''
     panel.show();send(s);panel.focus()
   }finally{pending=false}
 }
 ipcMain.handle('mini-action',async(event,op,ref)=>{
   if(!panel?.isVisible()||event.senderFrame!==panel.webContents.mainFrame||locked())return false
   try{
     if(op==='close'){hide();return true}
     if(['home','overview','commands'].includes(op)){hide();await act('open',op);return true}
     const s=compact(await read())
     if(!panel?.isVisible()||locked()||s.site!==ref?.site||s.owner!==ref.owner||s.state!==ref.state)return false
     if(op==='copy'){
       if(![s.self,...s.rows].some(n=>n&&n.id===ref.id&&n.ip&&n.ip===ref.ip))return false
       return !!(await act('copy',ref.ip))?.ok
     }
     if(op==='switch'&&['Running','Stopped','NeedsLogin'].includes(s.state)){
       hide()
       await act(s.state==='Running'?'disconnect':'connect')
       return true
     }
   }catch{}
   return false
 })
 return {toggle,send,hide,
   owns:frame=>!!panel&&!panel.isDestroyed()&&panel.webContents.mainFrame===frame,
   language:locale=>{
     if(panel&&!panel.isDestroyed())panel.webContents.send('mini-language',locale)
   }
 }
}
module.exports={fit,restored,remember,placement,compact,flyout}

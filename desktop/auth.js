const path=require('node:path')
const {issuer,server}=require('./site')
const {base}=require('./devices/client')
const accountURL=issuer+'/if/user/'
function allowed(url){
  try{
    const u=new URL(url)
    return u.protocol==='https:'&&!u.username&&!u.password&&
      [issuer,server].includes(u.origin)
  }catch{return false}
}
function identity(parent){
  const {BrowserWindow,session}=require('electron')
  const isolated=session.fromPartition('persist:perceptleap-identity',{cache:false})
  isolated.setPermissionRequestHandler((wc,p,done)=>done(false))
  isolated.setPermissionCheckHandler(()=>false)
  isolated.on('will-download',e=>e.preventDefault())
  isolated.webRequest.onBeforeRequest(({url},done)=>done({cancel:!allowed(url)}))
  let active
  function open(url){
    if(!allowed(url))throw Error('Invalid input')
    if(active?.url===url){active.window.focus();return}
    active?.window.destroy()
    const window=new BrowserWindow({parent,modal:true,width:740,height:720,
      title:'IsletLink | 屿连 · '+(url===accountURL?'账号中心':url===base+'login'?'设备管理':'登录并注册设备'),
      autoHideMenuBar:true,backgroundColor:'#191a20',icon:path.join(__dirname,'icon.png'),
      webPreferences:{session:isolated,contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:false}})
    active={window,url}
    window.removeMenu()
    window.on('page-title-updated',e=>e.preventDefault())
    const wc=window.webContents
    wc.on('did-finish-load',()=>{
      if(url===base+'login'&&wc.getURL()===base+'complete')window.close()
    })
    const title=window.getTitle()
    wc.on('did-start-loading',()=>window.setTitle(title+' · 加载中…'))
    wc.on('did-stop-loading',()=>window.setTitle(title))
    wc.setWindowOpenHandler(()=>({action:'deny'}))
    for(const event of ['will-navigate','will-redirect','will-frame-navigate']){
      wc.on(event,(e,target)=>{if(!allowed(e.url||target))e.preventDefault()})
    }
    window.once('closed',()=>{
      if(active?.window===window)active=null
      isolated.cookies.flushStore().catch(()=>{})
      if(!parent.isDestroyed())parent.webContents.send('identity-closed')
    })
    window.loadURL(url).catch(e=>{
      if(window.isDestroyed()||e.code==='ERR_ABORTED')return
      window.destroy()
      if(!parent.isDestroyed())parent.webContents.send('identity-error')
    })
  }
  return {open,partition:isolated,async clear(){
    active?.window.destroy()
    await isolated.clearStorageData()
    await isolated.clearAuthCache()
    await isolated.closeAllConnections()
  },complete(){
    if(active?.url.startsWith(server+'/register/'))active.window.destroy()
  }}
}
module.exports={identity,allowed,accountURL}

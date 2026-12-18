const {issuer,server}=require('./site')
const {base}=require('./devices/client')
const accountURL=issuer+'/if/user/'
function allowed(url){
  try{
    const u=new URL(url)
    return u.protocol==='https:'&&!u.username&&!u.password&&[issuer,server].includes(u.origin)
  }catch{return false}
}
function identity(parent){
  const {WebContentsView,session}=require('electron')
  const isolated=session.fromPartition('persist:perceptleap-identity',{cache:false})
  isolated.setPermissionRequestHandler((wc,p,done)=>done(false))
  isolated.setPermissionCheckHandler(()=>false)
  isolated.on('will-download',e=>e.preventDefault())
  isolated.webRequest.onBeforeRequest(({url},done)=>done({cancel:!allowed(url)}))
  let active,renewal,generation=0
  const alive=()=>!parent.isDestroyed()&&!parent.webContents.isDestroyed()
  function send(event,...args){
    if(alive())parent.webContents.send(event,...args)
  }
  function resize(){
    if(!active||active.silent||!alive())return
    const [width,height]=parent.getContentSize()
    active.view.setBounds({x:0,y:58,width,height:Math.max(1,height-58)})
  }
  // Detach before closing. Late load/redirect events never touch a retired view.
  function end(entry,reason='cancel'){
    if(!entry||active!==entry)return
    active=null
    clearTimeout(entry.timer)
    if(!entry.silent&&alive())parent.contentView.removeChildView(entry.view)
    if(!entry.wc.isDestroyed())entry.wc.close({waitForBeforeUnload:false})
    isolated.cookies.flushStore().catch(()=>{})
    if(entry.silent){entry.resolve(reason==='success');return}
    if(reason==='shutdown')return
    send('identity-closed',reason)
    if(reason==='error')send('identity-error')
  }
  function open(url,resolve){
    if(!allowed(url)||!alive())throw Error('Invalid input')
    if(active?.url===url&&!active.silent&&!active.wc.isDestroyed()){
      active.wc.focus()
      return
    }
    end(active,'replace')
    const view=new WebContentsView({webPreferences:{
      session:isolated,contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:false
    }})
    const wc=view.webContents
    const entry=active={view,wc,url,silent:!!resolve,resolve}
    const current=()=>active===entry&&alive()&&!wc.isDestroyed()
    const title=url===accountURL?'账号中心':url===base+'login'?'验证账号':'登录并注册设备'
    wc.setWindowOpenHandler(()=>({action:'deny'}))
    for(const event of ['will-navigate','will-redirect','will-frame-navigate']){
      wc.on(event,(e,target)=>{if(!current()||!allowed(e.url||target))e.preventDefault()})
    }
    wc.once('destroyed',()=>end(entry,'error'))
    wc.once('render-process-gone',()=>end(entry,'error'))
    wc.on('before-input-event',(e,input)=>{
      if(current()&&!entry.silent&&input.type==='keyDown'&&input.key==='Escape'){
        e.preventDefault()
        end(entry)
      }
    })
    wc.on('did-finish-load',()=>{
      if(!current())return
      const here=wc.getURL()
      if(url===base+'login'&&here===base+'complete')return end(entry,'success')
      if(entry.silent){
        if(here.startsWith(issuer+'/if/flow/default-authentication-flow/'))end(entry)
        return
      }
      send('identity-view',title,false)
    })
    if(entry.silent){
      // Never attach the background SSO view, even when interaction is required.
      entry.timer=setTimeout(()=>end(entry),20000)
    }else{
      view.setBackgroundColor('#191a20')
      parent.contentView.addChildView(view)
      resize()
      send('identity-view',title,true)
      wc.focus()
    }
    wc.loadURL(url).catch(e=>{
      if(current()&&e.code!=='ERR_ABORTED')end(entry,'error')
    })
  }
  function renew(){
    if(renewal)return renewal
    const id=generation
    renewal=(async()=>{
      if(!(await isolated.cookies.get({url:issuer+'/'})).length||active||!alive()||id!==generation)return false
      return new Promise(resolve=>open(base+'login',resolve))
    })().finally(()=>{renewal=null})
    return renewal
  }
  parent.on('resize',resize)
  parent.on('closed',()=>{generation++;end(active,'shutdown')})
  parent.webContents.on('did-start-navigation',(e,url,inPlace,main)=>{
    if(main&&!inPlace)end(active,'shutdown')
  })
  return {open,renew,partition:isolated,
    close(){if(active&&!active.silent)end(active)},
    async clear(){
      generation++
      end(active,'clear')
      await isolated.clearStorageData()
      await isolated.clearAuthCache()
      await isolated.closeAllConnections()
    },
    complete(){
      if(active?.url.startsWith(server+'/register/'))end(active,'success')
    }}
}
module.exports={identity,allowed,accountURL}

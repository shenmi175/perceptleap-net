const {issuer,server}=require('./site')
const {base}=require('./devices/client')
const accountURL=issuer+'/if/user/'
function allowed(url){
  try{
    const u=new URL(url)
    return u.protocol==='https:'&&!u.username&&!u.password&&[issuer,server].includes(u.origin)
  }catch{return false}
}
// Best effort when offline. Never select another browser's session, even for admins.
async function revokeCurrent(partition){
  const url=issuer+'/api/v3/core/authenticated_sessions/'
  const cookies=await partition.cookies.get({url})
  const csrf=cookies.find(c=>c.name==='authentik_csrf'&&c.secure)
  if(!csrf||!cookies.some(c=>c.name==='authentik_session'&&c.httpOnly&&c.secure))return
  const options={credentials:'include',redirect:'error',signal:AbortSignal.timeout(5000)}
  const res=await partition.fetch(url,options)
  if(!res.ok)return
  const current=(await res.json()).results.filter(row=>row.current===true)
  if(current.length!==1||!/^([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(current[0].uuid))return
  await partition.fetch(url+current[0].uuid+'/',{...options,method:'DELETE',
    headers:{'X-CSRFToken':csrf.value,Origin:issuer,Referer:issuer+'/'}})
}
function identity(parent){
  const {WebContentsView,session}=require('electron')
  const isolated=session.fromPartition('persist:perceptleap-identity',{cache:false})
  isolated.setPermissionRequestHandler((wc,p,done)=>done(false))
  isolated.setPermissionCheckHandler(()=>false)
  isolated.on('will-download',e=>e.preventDefault())
  isolated.webRequest.onBeforeRequest(({url},done)=>done({cancel:!allowed(url)}))
  let active,renewal,clearing=false,generation=0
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
    if(entry.step)entry.resolve(reason==='success'?entry.partition:null)
    if(reason==='shutdown')return
    send('identity-closed',reason)
    if(reason==='error')send('identity-error')
  }
  function open(url,resolve,step=false){
    if(clearing||!allowed(url)||!alive())throw Error('Invalid input')
    if(active?.url===url&&!active.silent&&!active.wc.isDestroyed()){
      active.wc.focus()
      return
    }
    end(active,'replace')
    const partition=step?session.fromPartition('step-'+require('node:crypto').randomUUID(),{cache:false}):isolated
    if(step){
      partition.setPermissionRequestHandler((wc,p,done)=>done(false))
      partition.setPermissionCheckHandler(()=>false)
      partition.on('will-download',e=>e.preventDefault())
      partition.webRequest.onBeforeRequest(({url},done)=>done({cancel:!allowed(url)}))
    }
    const view=new WebContentsView({webPreferences:{
      session:partition,contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:false
    }})
    const wc=view.webContents
    const entry=active={view,wc,url,step,partition,silent:!!resolve&&!step,resolve}
    const current=()=>active===entry&&alive()&&!wc.isDestroyed()
    const title=step?'重新登录以设置主设备':url===accountURL?'账号中心':url===base+'login'?'登录屿连':'登录并注册设备'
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
      if(here===base+'complete'){
        if(url===accountURL&&!entry.forwarded){
          entry.forwarded=true
          return navigate(accountURL)
        }
        if(step||entry.silent||url===base+'login')return end(entry,'success')
      }
      if(entry.silent){
        if(here===base+'required'||here.startsWith(base+'callback'))end(entry)
        return
      }
      send('identity-view',title,false,new URL(here).hostname)
    })
    if(entry.silent){
      // Never attach the background SSO view, even when interaction is required.
      entry.timer=setTimeout(()=>end(entry),20000)
    }else{
      if(step)entry.timer=setTimeout(()=>end(entry,'error'),300000)
      view.setBackgroundColor(require('electron').nativeTheme.shouldUseDarkColors?'#191b1e':'#ffffff')
      parent.contentView.addChildView(view)
      resize()
      send('identity-view',title,true)
      wc.focus()
    }
    function navigate(target){
      wc.loadURL(target).catch(e=>{
        if(current()&&e.code!=='ERR_ABORTED')end(entry,'error')
      })
    }
    // Enter through the provider-specific login flow, including from account settings.
    navigate(url===accountURL?base+'login':url)
  }
  function renew(){
    if(renewal)return renewal
    const id=generation
    renewal=(async()=>{
      const cookies=await isolated.cookies.get({url:issuer+'/',name:'authentik_session'})
      if(!cookies.some(c=>c.secure&&c.httpOnly)||active||clearing||!alive()||id!==generation)return false
      return new Promise(resolve=>open(base+'renew',resolve))
    })().finally(()=>{renewal=null})
    return renewal
  }
  parent.on('resize',resize)
  parent.on('closed',()=>{generation++;end(active,'shutdown')})
  parent.webContents.on('did-start-navigation',(e,url,inPlace,main)=>{
    if(main&&!inPlace)end(active,'shutdown')
  })
  return {open,renew,partition:isolated,
    stepUp:()=>new Promise(resolve=>open(base+'reauth',resolve,true)),
    close(){if(active&&!active.silent)end(active)},
    resetLocal(){return this.clear(null)},
    async clear(logout){
      generation++
      clearing=true
      end(active,'clear')
      try{
        if(logout)await Promise.allSettled([logout(),revokeCurrent(isolated)])
        await isolated.closeAllConnections()
        await isolated.clearStorageData()
        await isolated.clearAuthCache()
        await isolated.cookies.flushStore()
      }finally{clearing=false}
    },
    complete(){
      if(active?.url.startsWith(server+'/register/'))end(active,'success')
    }}
}
module.exports={identity,allowed,accountURL}

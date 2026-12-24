const {app,BrowserWindow,ipcMain,clipboard,session,Tray,Menu,nativeImage,shell,dialog,nativeTheme}=require('electron')
const {powerMonitor}=require('electron')
const site=require('./site')
const configured=!!site.server&&(!app.isPackaged||!!site.fingerprint)
const discovery=require('./discovery')
async function verifyLogin(){
  if(!site.fingerprint)return
  try{
    const result=await discovery.discover(site.server,site.fingerprint)
    if(result.issuer===site.issuer)return result
  }catch(e){
    if(e.name==='TimeoutError'||e.cause?.code||e.message==='service')throw Error('Site offline')
  }
  throw Error('Untrusted site')
}
const pairing=require('./pairing')
let net,accountURL,pairs,watchdog
let authWindow,management
const path=require('node:path')
const fs=require('node:fs')
// Keep the pre-rename profile and persistent auth partition across upgrades.
if(app.isPackaged&&!app.commandLine.hasSwitch('user-data-dir')){
  const profile=path.join(app.getPath('appData'),'PerceptLeap Net')
  fs.mkdirSync(profile,{recursive:true,mode:0o700})
  app.setPath('userData',profile)
  app.setPath('sessionData',profile)
}
app.name='IsletLink'
app.commandLine.appendSwitch('class','perceptleap-net')
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('disable-component-update')
let win,tray,quitting=false,lastMenu='',changing=false
const tools=require('./desktop-tools')
let trayBase
const themes=['system','light','dark']
const policy=require('./background/policy')
const shellUI=require('./shell/window')
const {screen,globalShortcut}=require('electron')
let mini
const keySearch='CommandOrControl+Alt+K'
function setSearch(active){
  if(!active){globalShortcut.unregister(keySearch);return true}
  if(!configured||!app.isPackaged)return false
  try{return globalShortcut.isRegistered(keySearch)||globalShortcut.register(keySearch,()=>{
    if(!screenLocked&&!sleeping&&!quitting&&!win.isDestroyed())trayAction('open','commands')
  })}catch{return false}
}
let background,automatic,autoMessage,screenLocked=false,sleeping=false
const visible=()=>!win.isDestroyed()&&win.isVisible()&&!win.isMinimized()
const factory={...policy.defaults,theme:'system',externalBrowser:false,keepTray:true,autoRefresh:true,offline:true,globalSearch:false}
const preferences={...factory}
const categories={
 general:['theme','keepTray','silentStart','offline','globalSearch'],
 identity:['externalBrowser'],
 network:['autoRecover','autoDNS','autoRefresh'],
 automation:['smart','targets','interval','history','retention','batterySaver','meteredSaver'],
 app:['autoCheck','autoDownload','scheduledInstall','installHour']
}
let saving=false
async function saveSettings(patch){
 if(saving)return {error:'正在保存另一项设置，请稍后重试。'}
 saving=true
 try{
   const next={...preferences,...patch}
   const shortcut=next.globalSearch!==preferences.globalSearch
   if(shortcut&&!setSearch(next.globalSearch))return {error:'系统快捷键不可用或已被占用，仍可在窗口内使用 Ctrl + K。'}
   const tmp=prefFile+'.'+process.pid+'.tmp'
   try{
     fs.writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flag:'wx'})
     fs.renameSync(tmp,prefFile)
   }catch{
     if(shortcut)setSearch(preferences.globalSearch)
     fs.rmSync(tmp,{force:true})
     return {error:'保存失败，请检查磁盘空间和写入权限。'}
   }
   Object.assign(preferences,next)
   if('theme' in patch)nativeTheme.themeSource=next.theme
   let pending=false
   if(Object.keys(patch).some(k=>Object.hasOwn(policy.defaults,k)||k==='autoRefresh')){
     pending=await background?.configure()===false
     watchdog?.wake()
   }
   return {ok:true,patch,pending}
 }finally{saving=false}
}
const prefFile=path.join(app.getPath('userData'),'preferences.json')
try{
  const saved=JSON.parse(fs.readFileSync(prefFile,'utf8'))
  for(const key of Object.keys(preferences))if(key==='theme'?themes.includes(saved[key]):policy.valid(key,saved[key]))preferences[key]=saved[key]
}catch{}
async function uninstall(){
  if(!app.isPackaged)return {error:'开发模式不能卸载已安装的客户端。'}
  const {response}=await dialog.showMessageBox(win,{type:'question',message:'卸载 IsletLink | 屿连？',
    detail:!site.server?'本机尚未配置服务器。':'两种方式都会断开网络，服务器记录不变。保留身份可在重装时恢复原设备。'+
      (process.platform==='win32'?'Windows 将保留已禁用的专用服务和配置。':'保留本机密钥及站点配置。')+
      '转让电脑前请选择清除身份。',
    buttons:!site.server?['取消','卸载']:['取消','保留身份并卸载','清除身份并卸载'],defaultId:0,cancelId:0})
  if(!response)return {cancel:true}
  const keep=!!site.server&&response===1
  const run=require('node:util').promisify(require('node:child_process').execFile)
  try{
    if(process.platform==='win32'){
      const target=path.join(path.dirname(process.execPath),'Uninstall.exe')
      await run(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
        ['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; Start-Process -FilePath $env:PL_UNINSTALL -Verb RunAs -ArgumentList "+(keep?"'/S','/KEEPIDENTITY'":"'/S'")],
        {windowsHide:true,env:{...process.env,PL_UNINSTALL:target}})
    }else{
      const desktop=path.join(app.getPath('desktop'),'perceptleap-net.desktop')
      const launcher=fs.readFileSync('/usr/share/applications/perceptleap-net.desktop','utf8')
      await run('/usr/bin/pkexec',['/usr/bin/dpkg',keep?'--remove':'--purge','perceptleap-net'])
      try{if(fs.readFileSync(desktop,'utf8')===launcher)fs.unlinkSync(desktop)}catch{}
    }
    try{tools.startup(app,false)}catch{}
    if(!keep)for(const file of ['pair-primary','pair-next','pair-claim'])pairing.forget(file)
    require('./fleet/client').clear();require("./backup").clear()
    if(authWindow)await authWindow.clear(management.logout).catch(()=>{})
    app.quit()
    return {ok:true}
  }catch{return {error:'卸载已取消或未能启动，请检查系统授权或使用系统应用管理。'}}
}
function show(){
  if(win.isMinimized())win.restore()
  win.show()
  win.focus()
}
function copy(value,secret=false){
  clipboard.writeText(value)
  if(secret)setTimeout(()=>{if(clipboard.readText()===value)clipboard.clear()},600000).unref()
}
async function authorize(url){
  if(!preferences.externalBrowser)return authWindow.open(url)
  try{await shell.openExternal(url)}
  catch{authWindow.open(url)}
}
async function change(op,value){
  if(changing)throw Error('Busy')
  changing=true
  const switching=op==='connect'||op==='disconnect'
  if(switching)background?.transition(true)
  try{
    if(['login','account'].includes(op))await verifyLogin()
    if(op==='account')return await authorize(accountURL)
    if(op==='login'||op==='connect'){
      const before=await net.status()
      if(before.state==='Running')return
      if(op==='connect'&&(!before.siteId||before.state!=='Stopped')){show();await verifyLogin()}
      const url=before.auth||await net.action('connect',null,before)
      const current=url?{auth:url}:await net.status()
      if(current.auth){
        show()
        await authorize(current.auth)
      }else if(!['Running','Starting'].includes(current.state))throw Error('Login not ready')
      return
    }
    if(op==='unattended'&&value&&!await confirm('启用无人值守连接？','退出桌面、注销或重启后，此电脑仍可接入私网。其他本机用户也可能使用这条连接，只有启用者能管理配置。仅在可信电脑上开启。'))return {cancel:true}
    await net.action(op,value)
    if(op==='disconnect'){
      // Confirm the engine accepted down before reporting a successful switch.
      for(let i=0;i<6;i++){
        net.invalidate()
        const after=await net.status()
        if(after.state==='Stopped'||after.state==='NeedsLogin')return
        await new Promise(r=>setTimeout(r,300))
      }
      throw Error('Stop not confirmed')
    }
  }finally{
    changing=false
    if(switching)background?.transition(false)
  }
}
const {menuModel}=require('./tray')
function installedUpgrade(){
  if(!app.isPackaged||process.platform!=='linux')return
  try{
    const pkg=JSON.parse(fs.readFileSync(path.join(__dirname,'package.json'),'utf8'))
    if(pkg.name==='perceptleap-net'&&pkg.version!==app.getVersion()&&/^\d+\.\d+\.\d+$/.test(pkg.version))return pkg.version
  }catch{} // dpkg may still be replacing the files
}
let prompting=false
async function offerRestart(version){
  if(prompting||transfer||changing||version!==installedUpgrade())return
  prompting=true
  try{
    if(await confirm('已安装 IsletLink v'+version+'，现在重启桌面？','当前运行 v'+app.getVersion()+'。重启只会关闭桌面窗口，不会重启组网服务。')&&
       version===installedUpgrade()&&!transfer&&!changing){
      app.relaunch()
      app.quit()
    }
  }finally{prompting=false}
}
async function trayAction(action,value){
  if(action==='mini'){
    try{await mini?.toggle()}catch{show()}
    return
  }
  if(action==='quit')return app.quit()
  if(action==='restart'){show();return offerRestart(value)}
  if(action==='open'){
    show()
    if(value!=='show')win.webContents.send('tray-open',value)
    else if(installedUpgrade())await offerRestart(installedUpgrade())
    return
  }
  try{
    if(action==='copy')return await handle('copy',value)
    await change(action)
  }catch{
    show()
    win.webContents.send('tray-open','error')
  }finally{
    if(!win.isDestroyed())win.webContents.send('network-resume')
  }
}
function updateTray(s){
  mini?.send(s)
  const model=menuModel(s,app.getVersion(),installedUpgrade(),trayAction)
  const signature=JSON.stringify(model)
  if(signature===lastMenu)return
  tray.setImage(tools.badge(trayBase,nativeImage,s))
  tray.setToolTip(model.tooltip)
  tray.setContextMenu(Menu.buildFromTemplate(model.items))
  lastMenu=signature
}
async function confirm(message,detail){
  const {response}=await dialog.showMessageBox(win,{type:'question',message,detail,buttons:['取消','确认'],defaultId:0,cancelId:0})
  return response===1
}
// Keep the original parsed request in the main process until an explicit
// decision arrives from this window. Never infer consent from a button index.
let review
function reviewPair(host,match){
  if(review)throw Error('busy')
  const id=require('node:crypto').randomUUID()
  return new Promise(resolve=>{
    const finish=approved=>{
      if(review?.id!==id)return
      review=null
      win.webContents.removeListener('did-start-loading',abort)
      resolve(approved)
    }
    const abort=()=>finish(false)
    review={id,finish}
    win.webContents.once('did-start-loading',abort)
    win.webContents.send('pair-review',{id,host,match})
  })
}
const updates=require('./updates')
let updateRequest,release,transfer,checkController
const routes={onRoute:route=>{if(!win.isDestroyed())win.webContents.send('update-route',route)}}
async function installUpdate(){
  if(!app.isPackaged||!release?.available||transfer||updateRequest)return {error:'请先检查更新，或等待当前操作完成。'}
  const selected=release
  const controller=new AbortController()
  transfer=controller
  const timeout=setTimeout(()=>controller.abort(),30*60*1000)
  let file
  try{
    file=await automatic?.take(selected)||await updates.download(selected,app.getPath('temp'),controller.signal,pct=>{
      if(!win.isDestroyed())win.webContents.send('update-progress',pct)
    },undefined,process.platform,routes)
    clearTimeout(timeout)
    if(controller.signal.aborted)return {cancel:true}
    if(!await confirm('安装 IsletLink | 屿连 v'+selected.latest+'？','已验证发布签名和安装包。请保存工作，更新会退出桌面程序，网络可能暂时断开。请选择原地更新以保留配置。'))return {cancel:true}
    const run=require('node:util').promisify(require('node:child_process').execFile)
    if(process.platform==='win32'){
      await run(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
        ['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; Start-Process -FilePath $env:PL_SETUP -Verb RunAs"],
        {windowsHide:true,env:{...process.env,PL_SETUP:file}})
      file=null // the Windows installer still needs this executable
    }else{
      await run('/usr/bin/pkexec',['/usr/bin/dpkg','--install',file])
      app.relaunch()
    }
    app.quit()
    return {ok:true}
  }catch{
    return {error:controller.signal.aborted?'下载已取消或超时。':file?'安装已取消或失败，请检查系统授权。':'下载或校验失败，安装包未运行。'}
  }finally{
    clearTimeout(timeout)
    if(file)await fs.promises.rm(path.dirname(file),{recursive:true,force:true}).catch(()=>{})
    transfer=null
  }
}
function snapshot(s,automation){
  return {...s,auth:!!s.auth,events:watchdog.history(),automation}
}
function startBackground(){
  const profile=app.getPath('userData')
  let previousState,owner
  const {client,request}=require('./background/agent')
  automatic=client({
    p:preferences,file:path.join(profile,'network-history.json'),version:app.getVersion(),
    call:app.isPackaged?request:body=>request(body,path.join(profile,'test-agent.sock')),
    focused:()=>app.isPackaged&&visible()&&win.isFocused()&&!sleeping&&!screenLocked&&!transfer&&!changing&&!quitting,
    install:async r=>{release=r;return installUpdate()},
    notify:(msg,r)=>{
      if(updateRequest||transfer)return
      if(r)release=r
      autoMessage=msg
      if(!win.isDestroyed())win.webContents.send('automatic',msg)
    }
  })
  background=require('./background/runtime').runtime({
    agent:automatic,net,p:preferences,visible,
    async readDevices(){
      const verified=await verifyLogin()
      return management.handle({action:'list'},verified?.enrolled===false)
    },
    primary:()=>pairs.handle({op:'primaryStatus'}),
    renew:async()=>{await verifyLogin();return authWindow.renew()},
    emit:(s,meta)=>{
      if(win.isDestroyed())return
      updateTray(s)
      if(!visible()||s.error&&!app.isPackaged&&process.env.PLNET_TEST_SOCKET)return
      if(s.state==='Running')authWindow.complete()
      const state=JSON.stringify([s.state,s.account,s.siteId,s.self?.nodeId,s.self?.online,!!s.auth,meta.diagnosis?.phase,meta.diagnosis?.issue?.code,meta.dns?.code])
      const current=JSON.stringify([s.siteId,s.self?.nodeId,s.account])
      if(owner&&owner!==current){require('./fleet/client').clear();require('./backup').clear();background.forget('backup')}
      owner=current
      const changed=state!==previousState
      previousState=state
      if(changed||meta.manual||dashboard||preferences.smart||preferences.autoRefresh||s.auth||['NoState','Starting','NeedsMachineAuth'].includes(s.state)||s.self?.online===false)
        win.webContents.send('snapshot',snapshot(s,meta))
    }
  })
}
let dashboard=false
const pairMonitor=require('./background/pair-watch').pairWatch({
  read:input=>pairs.handle(input),
  paused:()=>screenLocked||sleeping||quitting||win.isDestroyed(),
  emit:event=>{if(!win.isDestroyed())win.webContents.send('pair-state',event)}
})
let pairTimer
function stopPolling(){
 pairMonitor.stop()
 if(pairTimer){clearTimeout(pairTimer.id);pairTimer.resolve(false);pairTimer=null}
}
async function handle(op,value){
  if(op==='stopPolling'){stopPolling();return true}
  if(op==='watchPair'&&configured)return pairMonitor.start(value)
  if(op==='pairDelay'&&configured){
    stopPolling()
    return new Promise(resolve=>{
      pairTimer={resolve,id:setTimeout(()=>{pairTimer=null;resolve(!quitting)},Math.max(800,Math.min(Number(value)||2500,10000)))}
    })
  }
  if(op==='pairDecision'){
    if(!review||value?.id!==review.id||!['approve','cancel'].includes(value.action))throw Error('Invalid input')
    review.finish(value.action==='approve')
    return {ok:true}
  }
  if(op==="fleet"&&configured&&visible()&&!screenLocked){
    await verifyLogin()
    return require("./fleet/client").handle(value,authWindow,confirm,site.server,copy)
  }
  if(op==="backup"&&configured){
    await verifyLogin()
    const run=()=>require("./backup").handle(value,authWindow,confirm,dialog,win)
    if(value.op==='status'&&!value.login)return background.session('backup',300000,run,!value.passive)
    try{return await run()}finally{background.forget('backup')}
  }
  if(op==='mini'&&configured&&visible()){await trayAction('mini');return {ok:true}}
  if(op==='context'&&configured){dashboard=!!value.dashboard;background.context(value);return {ok:true}}
  if(op==='pair'&&configured){
    if(value.op==='primaryStatus')return !screenLocked&&!sleeping&&await background.master()||{error:'暂时无法确认主设备。'}
    if(['pending','poll'].includes(value.op))return {error:'使用配对状态订阅'}
    if(!['setPrimary','unsetPrimary'].includes(value.op))return pairs.handle(value)
    try{return await pairs.handle(value)}finally{background.forget('primary');background.forget('devices')}
  }
  if(op==='configure'&&!configured)return configureSite(value)
  if(!configured){
    if(!['settings','setting','uninstall','checkUpdates','installUpdate','cancelUpdate'].includes(op))
      return {error:'请先粘贴组网码或登录组网账号。'}
  }
  if(op==='resetSettings'){
    if(!Object.hasOwn(categories,value))throw Error('Invalid input')
    const note={general:'不改变系统启动项。',identity:'仅恢复登录方式，保留登录和设备。',network:'不改变私网 DNS 和无人值守连接。',automation:'停止自动探测及历史写入，原始探测恢复保留 24 小时，超期数据将自动清理。',app:'关闭自动更新。'}[value]
    if(!await confirm('恢复此分类的默认设置？',note))return {cancel:true}
    return saveSettings(Object.fromEntries(categories[value].map(k=>[k,factory[k]])))
  }
  if(op==='storageDetails'){
    if(screenLocked||!visible())return {error:'请解锁后查看。'}
    const s=await net.status()
    if(!s.self?.nodeId)return {error:'等待本机接入。'}
    return automatic.check(op,s)
  }
  if(op==='clearHistory'){
    if(screenLocked||!visible())return {error:'请解锁并打开客户端。'}
    const s=await net.status()
    if(!s.self?.nodeId)return {error:'请先连接本机网络。'}
    if(!await confirm('清除本机全部监测历史？','将永久删除当前系统用户所有站点的流量、探测、在线记录、统计和事件。保留账号、设备与收藏。已开启的记录将继续采集。'))return {cancel:true}
    try{await background.clearHistory(s);background.wake();return {ok:true}}
    catch{return {error:'未确认清除成功，请检查后台服务后重试。'}}
  }
  if(op==='copySite'){
    const text={host:new URL(site.server).hostname,identity:new URL(site.issuer).hostname,pin:site.fingerprint}
    if(!Object.hasOwn(text,value)||!text[value])throw Error('Invalid input')
    copy(text[value]);return {ok:true}
  }
  if(op==='linkRestored'){background.wake();return {ok:true}}
  if(op==='closeIdentity'){authWindow.close();return {ok:true}}
  if(op==='identitySessions')return require('./sessions').manage(authWindow.partition,undefined,confirm)
  if(op==='revokeSession'&&typeof value==='string')return require('./sessions').manage(authWindow.partition,value,confirm)
  if(op==='devices'){
    if(value.action==='list'){
      if(screenLocked||sleeping)return {temporary:true,error:'请解锁后查看管理信息。'}
      const r=await background.devices(value.force===true)
      return r||{temporary:true,error:'设备管理连接暂不可用。'}
    }
    await verifyLogin()
    try{return await management.handle(value)}finally{background.forget('devices')}
  }
  if(op==='cancelUpdate'){automatic?.cancel();checkController?.abort();transfer?.abort();return {ok:true}}
  if(op==='installUpdate')return installUpdate()
  if(op==='checkUpdates'){
    if(transfer)return {error:'正在下载更新。'}
    if(!updateRequest){
      release=null
      checkController=new AbortController()
      updateRequest=updates.check(app.getVersion(),process.platform,AbortSignal.any([checkController.signal,AbortSignal.timeout(30000)]),routes)
        .then(r=>{release=r;return r})
        .catch(e=>({error:checkController.signal.aborted?'已取消检查。':/signature|manifest|Unexpected|Invalid/i.test(e.message)?'更新清单校验失败，已停止更新。':'无法连接 GitHub，请检查网络和代理后重试。'}))
        .finally(()=>{updateRequest=null;checkController=null})
    }
    return updateRequest
  }
  if(op==='repair'||op==='recheck'){
    if(!configured||changing||sleeping||screenLocked||!visible())return {ok:false}
    const s=await net.status()
    if(s.state!=='Running'||!s.self?.nodeId||s.self.nodeId!==value?.owner||s.siteId!==value?.site)return {ok:false}
    const result=await automatic.check(op,s)
    background.wake()
    return result
  }
  if(op==='exportReport'){
    const s=await net.status()
    const summary=tools.report(s,app.getVersion(),watchdog.history(),background.view(s))
    const result=await dialog.showSaveDialog(win,{defaultPath:'IsletLink-diagnostics-'+Date.now()+'.json'})
    if(result.canceled)return {cancel:true}
    try{await fs.promises.writeFile(result.filePath,JSON.stringify(summary,null,2),{flag:'wx',mode:0o600});return {ok:true}}
    catch{return {error:'请另选一个可写的新文件。'}}
  }
  if(op==='settings')return {...preferences,autoMessage,startup:tools.startupEnabled(app),windows:process.platform==='win32',version:app.getVersion(),configured,
    fingerprint:site.fingerprint,continuePair:configured&&app.commandLine.hasSwitch('continue-pair'),continueLogin:!!site.fingerprint&&app.commandLine.hasSwitch('continue-login'),
    host:site.server?new URL(site.server).hostname:'未配置服务器',issuer:site.server?new URL(site.issuer).hostname:''}
  if(op==='setting'){
    if(value.key==='startup'&&typeof value.enabled==='boolean'){
      try{if(app.isPackaged&&tools.startup(app,value.enabled)===value.enabled)return {ok:true}}catch{}
      return {error:'无法修改系统启动项，请检查系统权限。'}
    }
    if(!Object.hasOwn(preferences,value.key)||(value.key==='theme'?!themes.includes(value.enabled):!policy.valid(value.key,value.enabled)))throw Error('Invalid input')
    return saveSettings({[value.key]:value.enabled})
  }
  if(op==='clearIdentity'){
    if(!await confirm('清除应用内登录会话？','下次访问账号中心时需重新登录。已注册设备的网络连接不受影响。'))return {cancel:true}
    background.invalidate()
    stopPolling()
    pairs.clear()
    require('./fleet/client').clear();require("./backup").clear()
    await authWindow.clear(management.logout)
    background.invalidate()
    return {ok:true}
  }
  if(op==='uninstall')return transfer?{error:'请先结束更新。'}:uninstall()
  if(op==='copyLogin'){
    await verifyLogin()
    const {auth}=await net.status()
    if(!auth)throw Error('Invalid input')
    copy(auth,true)
    return {ok:true}
  }
  if(op==='benchmark'||op==='watchPort'){
    if(!configured||!visible()||screenLocked||sleeping||changing)return {code:'changed'}
    const s=await net.status()
    const n=require('./network').resolveDevice(s,value)
    if(!n?.online||s.stale||n.ip!==value.ip||s.self?.nodeId!==value.owner||n.nodeId===value.owner)return {code:'changed'}
    const port=op==='watchPort'?value.port:0
    if(!Number.isInteger(port)||port<0||port>65535)return {code:'invalid'}
    return require('./background/agent').request({op,site:s.siteId,owner:s.self.nodeId,node:n.nodeId,ip:n.ip,port})
      .catch(()=>({code:'agent'}))
  }
  if(['testService','testConnection','diagnoseDNS'].includes(op)){
    const result=await (op==='testService'?net.service(value):op==='testConnection'?background.test(value):net.checkDNS(value))
    if(op==='testService')watchdog.record(result.code==='connected'?'TCP 连接成功':'TCP 未建立连接')
    if(op==='testConnection')watchdog.record(result.error?'探测未完成':result.received?'收到私网应答':'私网探测无应答')
    if(op==='diagnoseDNS')watchdog.record(['ok','ipv4','ipv6'].includes(result.code)?'系统 DNS 匹配':result.code==='partial'?'DNS 只返回部分地址':'DNS 需检查')
    return result
  }
  if(op==='dns'||op==='unattended'){
    const result=await change(op,value)
    return result||{ok:true}
  }
  if(op==='status'){
    const s=await net.status().catch(error=>{updateTray({});throw error})
    if(s.state==='Running')authWindow.complete()
    updateTray(s)
    await automatic.read(visible())
    background.accept(s)
    return snapshot(s,background.view(s))
  }
  if(op==='downloadClient'){
    if(!['linux','win32','android'].includes(value)||transfer||updateRequest)return {error:'请检查平台或等待当前下载结束。'}
    const controller=transfer=new AbortController()
    const timeout=setTimeout(()=>controller.abort(),300000)
    let file
    try{
      const release=await updates.check('0.0.0',value,AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]),routes)
      if(updates.compare(release.latest,app.getVersion()))return {error:'公开版本较旧，请使用本地同版本安装包。'}
      file=await updates.download(release,app.getPath('temp'),controller.signal,pct=>{
        if(!win.isDestroyed())win.webContents.send('client-progress',pct)
      },undefined,value,routes)
      const target=path.join(app.getPath('downloads'),release.file)
      await fs.promises.copyFile(file,target,fs.constants.COPYFILE_EXCL)
      shell.showItemInFolder(target)
      return {ok:true}
    }catch(e){return {error:e.code==='EEXIST'?'下载目录已有同名文件，请先核对。':controller.signal.aborted?'下载已取消或超时。':'未能下载并验证安装包，请使用本地安装包。'}}
    finally{
      clearTimeout(timeout)
      if(file)await fs.promises.rm(path.dirname(file),{recursive:true,force:true}).catch(()=>{})
      transfer=null
    }
  }
  if(op==='installer'){
    const file=value==='Android'?'IsletLink-Android-'+app.getVersion()+'-arm64.apk':value==='Windows'?'PerceptLeap-Net-Setup-x64.exe':'perceptleap-net_amd64.deb'
    for(const folder of [app.getPath('downloads'),app.getPath('desktop'),path.join(app.getPath('downloads'),'IsletLink-'+app.getVersion())]){
      const source=path.join(folder,file)
      if(fs.statSync(source,{throwIfNoEntry:false})?.isFile()){
        shell.showItemInFolder(source)
        return {ok:true}
      }
    }
    return {error:'未找到安装包。请向管理员索取 '+file+'。'}
  }
  if(op==='copy'){
    const s=await net.status()
    if(!value||typeof value!=='string')throw Error('Invalid input')
    if(!require('./network').listDevices(s).some(n=>n?.addresses?.includes(value)||n?.dns===value)){
      const result=await management.handle({action:'list'})
      if(!result.devices?.some(n=>n.addresses.includes(value))){
        const managed=await require('./fleet/client').handle({op:'list',passive:true},authWindow,confirm,site.server,copy)
        if(!managed.servers?.some(s=>s.ips.includes(value)))throw Error('Invalid input')
      }
    }
    copy(value)
  }else if(['login','connect','account','disconnect'].includes(op))await change(op,value)
  else throw Error('Invalid input')
  return {ok:true}
}
let importing=false
async function configureSite(value){
  if(importing||transfer)return {error:'请等待当前操作完成。'}
  importing=true
  try{
    if(value?.mode==='pair'){
      const progress=text=>{if(!win.isDestroyed())win.webContents.send('pair-progress',text)}
      const config=await pairing.reserve(value,reviewPair,progress)
      if(!config)return {cancel:true}
      progress('请完成系统授权，屿连将重启并等待批准。')
      try{return await installSite(config,true)}catch{pairing.forget('pair-claim');return {error:'系统授权未完成，请重新申请配对。'}}
    }
    const {network,pin}=discovery.loginTarget(value)
    if(site.server&&site.server!=='https://'+site.hostname(network))throw Error('mismatch')
    const config=await discovery.discover(network,pin)
    if(site.server&&config.issuer!==site.issuer)throw Error('mismatch')
    return await installSite(config).catch(e=>({error:e.code===17?'检测到服务或配置冲突，请检查系统中的 Tailscale。':'保存失败，请检查系统授权和网络服务，然后重试。'}))
  }catch(e){
    if(pairing.errors[e.message])return {error:pairing.errors[e.message]}
    if(e.message==='first')return {first:true,error:'这个站点尚未初始化。请在首台设备上核对管理员提供的公钥指纹。'}
    const messages={pin:'请输入完整的 64 位 SHA-256 公钥指纹。',account:'请使用 用户名@组网域名 格式。',mismatch:'站点指纹或身份域名不匹配，已停止接入。','Invalid server':'请输入有效的组网域名。'}
    return {error:messages[e.message]||'无法验证站点，请核对域名、网络连接和设备服务版本。'}
  }
  finally{importing=false}
}
async function installSite({server,issuer,fingerprint},pair=false){
  const answer=pair?{response:1}:await dialog.showMessageBox({type:'question',message:'确认你的登录站点',
    detail:'网络服务　'+server+'\n身份服务　'+issuer+'\n请核对组织域名，确认后将授权保存并重启屿连。',
    buttons:['取消','继续'],defaultId:0,cancelId:0})
  if(answer.response!==1)return {cancel:true}
  const run=require('node:util').promisify(require('node:child_process').execFile)
  const network=new URL(server).hostname,identity=new URL(issuer).hostname
  if(process.platform==='win32'){
    // Only validated DNS names cross the elevation boundary.
    const command=String.raw`$ErrorActionPreference='Stop'
      $file=Join-Path $env:ProgramFiles 'PerceptLeap Engine\engine.ps1'
      $arguments=@('-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',('"'+$file+'"'),'-Configure','-Network',$env:ISLET_NETWORK,'-Identity',$env:ISLET_IDENTITY,'-Fingerprint',$env:ISLET_PIN)
      $child=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -Verb RunAs -Wait -PassThru
      exit $child.ExitCode`
    await run(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',command],
      {windowsHide:true,env:{...process.env,ISLET_NETWORK:network,ISLET_IDENTITY:identity,ISLET_PIN:fingerprint}})
  }else await run('/usr/bin/pkexec',['/opt/perceptleap-net/import-site',network,identity,fingerprint])
  app.relaunch({args:[...process.argv.slice(1).filter(v=>!v.startsWith('--continue-')),pair?'--continue-pair':'--continue-login']})
  app.quit()
}
if(!app.requestSingleInstanceLock())app.quit()
else app.whenReady().then(async()=>{
  if(site.invalid||!['linux','win32'].includes(process.platform)){
    dialog.showErrorBox('站点配置不可用','本机保存的站点信息已损坏，请联系管理员核对设备配置。')
    app.quit()
    return
  }
  nativeTheme.themeSource=preferences.theme
  session.defaultSession.setPermissionRequestHandler((wc,p,done)=>done(false))
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,done)=>done({cancel:true}))
  const icon=nativeImage.createFromPath(path.join(__dirname,'icon.png'))
  const autostart=app.commandLine.hasSwitch('autostart')
  if(configured&&app.isPackaged&&!autostart){
    const first=!fs.existsSync(prefFile)&&!fs.existsSync(path.join(app.getPath('userData'),'startup-initialized'))
    try{
      if(tools.startupEnabled(app)||first&&(app.commandLine.hasSwitch('continue-login')||app.commandLine.hasSwitch('continue-pair')))tools.startup(app,true)
      fs.writeFileSync(path.join(app.getPath('userData'),'startup-initialized'),'1')
    }catch{}
  }
  const layoutFile=path.join(app.getPath('userData'),'window.json')
  const layout=shellUI.restored(screen,layoutFile)
  win=new BrowserWindow({show:!(autostart&&configured&&preferences.silentStart),...layout.bounds,icon,autoHideMenuBar:true,
    backgroundColor:nativeTheme.shouldUseDarkColors?'#111315':'#f6f7f9',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'preload.js')}})
  shellUI.remember(win,layoutFile,layout.maximized&&!autostart)
  app.on('before-quit',()=>{setSearch(false);stopPolling();quitting=true;transfer?.abort();background?.stop()})
  if(configured){
    const {engine,binary,watchSession}=require('./engine')
    const auth=require('./auth')
    accountURL=auth.accountURL
    net=engine(!app.isPackaged && process.env.PLNET_TEST_SOCKET)
    app.once('will-quit',net.close)
    if(process.platform==='win32'&&(app.isPackaged||!process.env.PLNET_TEST_SOCKET)){
      const stop=watchSession(binary(process.platform),undefined,3000,()=>{
        if(!sleeping&&preferences.autoRefresh)watchdog?.wake()
      })
      app.once('will-quit',stop)
    }
    authWindow=auth.identity(win)
    pairs=pairing.pairing(win,net,authWindow,verifyLogin,confirm,reviewPair)
    management=require('./devices/client').management(authWindow.partition,authWindow,net,confirm,pairs.send)
    startBackground()
    trayBase=icon
    tray=new Tray(icon.resize({width:24,height:24}))
    updateTray({state:'NoState'})
    mini=shellUI.flyout({electron:require('electron'),tray,read:()=>{net.invalidate();return net.status()},act:trayAction,locked:()=>screenLocked||sleeping||quitting})
    tray.on('click',()=>trayAction('mini'))
    if(preferences.globalSearch&&!setSearch(true))preferences.globalSearch=false
    app.on('second-instance',()=>trayAction('open','show'))
    win.on('close',e=>{if(!quitting&&app.isPackaged&&preferences.keepTray){e.preventDefault();win.hide()}})
    watchdog=background
    watchdog.start()
    const sessionClock=setInterval(()=>{
      if(visible()&&!screenLocked&&!sleeping)win.webContents.send('sync-settings')
    },60000)
    sessionClock.unref()
    function wake(reason){
      watchdog.wake()
      if(visible()&&(!preferences.autoRefresh||reason))win.webContents.send('network-resume')
    }
    powerMonitor.on('suspend',()=>{sleeping=true;mini?.hide()})
    powerMonitor.on('resume',()=>{sleeping=false;wake('系统唤醒')})
    powerMonitor.on('lock-screen',()=>{screenLocked=true;if(!win.isDestroyed())win.webContents.send('hide-pair-code');mini?.hide();background.lock(true)})
    powerMonitor.on('unlock-screen',()=>{screenLocked=false;background.lock(false);wake('桌面解锁')})
    win.on('show',()=>wake())
    win.on('restore',()=>wake())
  }else app.on('second-instance',()=>{win.show();win.focus()})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  ipcMain.handle('net',async(event,op,value)=>{
    if(event.senderFrame!==win.webContents.mainFrame)return
    try{return await handle(op,value)}
    catch(e){
      if(op==="backup"&&e.message!=="Untrusted site")return {error:"状态未知，请检查服务器连接与文件权限后刷新。"}
      if(e.message==='Site offline')return {temporary:true,code:'unreachable',error:'暂时无法连接站点，请检查网络。'}
      if(op==='pair'&&e.message!=='Untrusted site')return {code:Object.hasOwn(pairing.errors,e.message)?e.message:'failed',error:pairing.errors[e.message]||pairing.errors.failed}
      if(e.message==='Untrusted site')return {code:'mismatch',error:'无法验证服务器签名或身份域名，已停止登录。请检查网络并联系管理员。'}
      if(e.message==='Stop not confirmed')return {error:'网络引擎尚未确认断开，请刷新检查。'}
      if(e.message==='Invalid input')return {error:'内容格式不正确，请检查后重试。'}
      if(op==='unattended'||op==='dns')return {error:'设置未生效，请确认已连接并有权修改本机的网络设置。'}
      if(op==='account')return {error:'无法打开账号中心，请检查网络。'}
      if(op==='login'||op==='connect')return {error:'未获取到登录链接，请检查网络服务和控制服务器连接。'}
      return {error:'无法操作网络引擎，请检查服务状态和本机授权。'}
    }
  })
  win.loadFile('index.html')
})
app.on('window-all-closed',()=>app.quit())

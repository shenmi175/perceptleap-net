const {app,BrowserWindow,ipcMain,clipboard,session,Tray,Menu,nativeImage,shell,dialog,nativeTheme}=require('electron')
const {powerMonitor}=require('electron')
const site=require('./site')
let net,accountURL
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
const themes=['system','light','dark']
const preferences={theme:'system',externalBrowser:false,keepTray:true,autoRefresh:true,offline:true}
const prefFile=path.join(app.getPath('userData'),'preferences.json')
try{
  const saved=JSON.parse(fs.readFileSync(prefFile,'utf8'))
  for(const key of Object.keys(preferences))if(key==='theme'?themes.includes(saved[key]):typeof saved[key]==='boolean')preferences[key]=saved[key]
}catch{}
async function uninstall(){
  if(!app.isPackaged)return {error:'开发模式不能卸载已安装的客户端。'}
  const {response}=await dialog.showMessageBox(win,{type:'question',message:'卸载 IsletLink | 屿连？',
    detail:'两种方式都会断开网络，服务器记录不变。保留身份可在重装时恢复原设备。'+
      (process.platform==='win32'?'Windows 将保留已禁用的专用服务和配置。':'保留本机密钥及站点配置。')+
      '转让电脑前请选择清除身份。',
    buttons:['取消','保留身份并卸载','清除身份并卸载'],defaultId:0,cancelId:0})
  if(!response)return {cancel:true}
  const keep=response===1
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
    await authWindow.clear(management.logout).catch(()=>{})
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
  try{
    if(op==='account')return await authorize(accountURL)
    if(op==='login'||op==='connect'){
      const before=await net.status()
      if(before.state==='Running')return
      const url=before.auth||await net.action('connect',null,before)
      const current=url?{auth:url}:await net.status()
      if(current.auth){
        await authorize(current.auth)
      }else if(!['Running','Starting'].includes(current.state))throw Error('Login not ready')
      return
    }
    if(op==='unattended'&&value&&!await confirm('启用无人值守连接？','退出桌面、注销或重启后，此电脑仍可接入私网。其他本机用户也可能使用这条连接，只有启用者能管理配置。仅在可信电脑上开启。'))return {cancel:true}
    await net.action(op,value)
  }finally{changing=false}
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
    if(action==='connect')show()
    await change(action)
  }catch{
    show()
    win.webContents.send('tray-open','error')
  }finally{
    if(!win.isDestroyed())win.webContents.send('network-resume')
  }
}
function updateTray(s){
  const model=menuModel(s,app.getVersion(),installedUpgrade(),trayAction)
  const signature=JSON.stringify(model)
  if(signature===lastMenu)return
  tray.setToolTip(model.tooltip)
  tray.setContextMenu(Menu.buildFromTemplate(model.items))
  lastMenu=signature
}
async function confirm(message,detail){
  const {response}=await dialog.showMessageBox(win,{type:'question',message,detail,buttons:['取消','确认'],defaultId:0,cancelId:0})
  return response===1
}
const updates=require('./updates')
let updateRequest,release,transfer
async function installUpdate(){
  if(!app.isPackaged||!release?.available||transfer||updateRequest)return {error:'请先检查更新，或等待当前操作完成。'}
  const selected=release
  const controller=new AbortController()
  transfer=controller
  const timeout=setTimeout(()=>controller.abort(),30*60*1000)
  let file
  try{
    file=await updates.download(selected,app.getPath('temp'),controller.signal,pct=>{
      if(!win.isDestroyed())win.webContents.send('update-progress',pct)
    })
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
async function handle(op,value){
  if(op==='closeIdentity'){authWindow.close();return {ok:true}}
  if(op==='identitySessions')return require('./sessions').manage(authWindow.partition,undefined,confirm)
  if(op==='revokeSession'&&typeof value==='string')return require('./sessions').manage(authWindow.partition,value,confirm)
  if(op==='devices')return management.handle(value)
  if(op==='cancelUpdate'){transfer?.abort();return {ok:true}}
  if(op==='installUpdate')return installUpdate()
  if(op==='checkUpdates'){
    if(transfer)return {error:'正在下载更新。'}
    if(!updateRequest){
      release=null
      updateRequest=updates.check(app.getVersion())
        .then(r=>{release=r;return r})
        .catch(()=>({error:'无法获取或验证 GitHub 发布信息，请稍后重试。'}))
        .finally(()=>{updateRequest=null})
    }
    return updateRequest
  }
  if(op==='settings')return {...preferences,windows:process.platform==='win32',version:app.getVersion(),host:new URL(require('./site').server).hostname}
  if(op==='setting'){
    if(!Object.hasOwn(preferences,value.key)||(value.key==='theme'?!themes.includes(value.enabled):typeof value.enabled!=='boolean'))throw Error('Invalid input')
    const next={...preferences,[value.key]:value.enabled}
    fs.writeFileSync(prefFile,JSON.stringify(next),{mode:0o600})
    Object.assign(preferences,next)
    if(value.key==='theme')nativeTheme.themeSource=next.theme
    return {ok:true}
  }
  if(op==='clearIdentity'){
    if(!await confirm('清除应用内登录会话？','下次访问账号中心时需重新登录。已注册设备的网络连接不受影响。'))return {cancel:true}
    await authWindow.clear(management.logout)
    return {ok:true}
  }
  if(op==='uninstall')return transfer?{error:'请先结束更新。'}:uninstall()
  if(op==='copyLogin'){
    const {auth}=await net.status()
    if(!auth)throw Error('Invalid input')
    copy(auth,true)
    return {ok:true}
  }
  if(op==='testConnection')return net.probe(value)
  if(op==='diagnoseDNS')return net.checkDNS(value)
  if(op==='dns'||op==='unattended'){
    const result=await change(op,value)
    return result||{ok:true}
  }
  if(op==='status'){
    const s=await net.status().catch(error=>{updateTray({});throw error})
    if(s.state==='Running')authWindow.complete()
    updateTray(s)
    return {...s,auth:!!s.auth}
  }
  if(op==='siteCode'){
    const code='islet:'+new URL(site.server).hostname+'/'+new URL(site.issuer).hostname
    return {code}
  }
  if(op==='copySiteCode'){
    copy((await handle('siteCode')).code)
    return {ok:true}
  }
  if(op==='exportSite'){
    const {canceled,filePath}=await dialog.showSaveDialog(win,{title:'导出站点配置',defaultPath:'site.json',filters:[{name:'站点配置',extensions:['json']}]})
    if(canceled)return {cancel:true}
    if(!filePath?.toLowerCase().endsWith('.json'))return {error:'请选择 JSON 文件。'}
    const config={network:new URL(site.server).hostname,identity:new URL(site.issuer).hostname}
    try{await fs.promises.writeFile(filePath,JSON.stringify(config,null,2),{mode:0o600,flag:'wx'})}
    catch{return {error:'请选择可写目录和未占用的文件名。'}}
    return {ok:true}
  }
  if(op==='downloadClient'){
    if(!['linux','win32'].includes(value)||transfer)return {error:'请检查平台或等待当前下载结束。'}
    const controller=transfer=new AbortController()
    const timeout=setTimeout(()=>controller.abort(),300000)
    let file
    try{
      const release=await updates.check('0.0.0',value)
      if(updates.compare(release.latest,app.getVersion()))return {error:'公开版本较旧，请使用本地同版本安装包。'}
      file=await updates.download(release,app.getPath('temp'),controller.signal,pct=>{
        if(!win.isDestroyed())win.webContents.send('client-progress',pct)
      },undefined,value)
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
    const file=value==='Windows'?'PerceptLeap-Net-Setup-x64.exe':'perceptleap-net_amd64.deb'
    for(const folder of [app.getPath('downloads'),app.getPath('desktop')]){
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
      if(!result.devices?.some(n=>n.addresses.includes(value)))throw Error('Invalid input')
    }
    copy(value)
  }else if(['login','connect','join','account','disconnect'].includes(op))await change(op,value)
  else throw Error('Invalid input')
  return {ok:true}
}
async function importSite(){
  if(site.invalid||process.platform!=='linux'){
    dialog.showErrorBox('站点配置不可用','请联系管理员检查系统中的 site.json。')
    return
  }
  nativeTheme.themeSource=preferences.theme
  const setup=new BrowserWindow({width:580,height:470,minWidth:480,minHeight:400,autoHideMenuBar:true,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'preload.js')}})
  setup.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  setup.webContents.on('will-navigate',e=>e.preventDefault())
  let importing=false
  ipcMain.handle('net',async(event,op,code)=>{
    if(event.senderFrame!==setup.webContents.mainFrame||op!=='configure'||importing)return
    importing=true
    try{
      let config
      if(code===null){
        const choice=await dialog.showOpenDialog(setup,{title:'选择站点配置',filters:[{name:'JSON',extensions:['json']}]})
        if(choice.canceled)return {cancel:true}
        config=site.parse(choice.filePaths[0])
      }else config=site.fromCode(code)
      return await installSite(config)
    }catch{return {error:'请检查接入码或配置文件，并确认已授权写入站点。'}}
    finally{importing=false}
  })
  const closed=new Promise(resolve=>setup.once('closed',resolve))
  await setup.loadFile('setup.html')
  await closed
}
async function installSite({server,issuer}){
  const answer=await dialog.showMessageBox({type:'question',message:'确认使用此站点？',
    detail:'网络服务　'+server+'\n身份服务　'+issuer+'\n请核对两个地址，仅导入可信配置。',
    buttons:['取消','导入'],defaultId:0,cancelId:0})
  if(answer.response!==1)return {cancel:true}
  const run=require('node:util').promisify(require('node:child_process').execFile)
  await run('/usr/bin/pkexec',['/opt/perceptleap-net/import-site',new URL(server).hostname,new URL(issuer).hostname])
  app.relaunch()
  app.quit()
}
if(!app.requestSingleInstanceLock())app.quit()
else app.whenReady().then(async()=>{
  if(!site.server){
    try{await importSite()}catch{dialog.showErrorBox('站点导入失败','请检查配置中的 network、identity 域名及系统授权，然后重新打开应用。')}
    app.quit()
    return
  }
  const {engine,binary,watchSession}=require('./engine')
  const auth=require('./auth')
  accountURL=auth.accountURL
  net=engine(!app.isPackaged && process.env.PLNET_TEST_SOCKET)
  app.once('will-quit',net.close)
  if(process.platform==='win32'){
    const stop=watchSession(binary('win32'))
    app.once('will-quit',stop)
  }
  nativeTheme.themeSource=preferences.theme
  session.defaultSession.setPermissionRequestHandler((wc,p,done)=>done(false))
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_,done)=>done({cancel:true}))
  const icon=nativeImage.createFromPath(path.join(__dirname,'icon.png'))
  win=new BrowserWindow({width:1040,height:728,minWidth:800,minHeight:580,icon,autoHideMenuBar:true,
    backgroundColor:nativeTheme.shouldUseDarkColors?'#111315':'#f6f7f9',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,preload:path.join(__dirname,'preload.js')}})
  authWindow=auth.identity(win)
  management=require('./devices/client').management(authWindow.partition,authWindow,net,confirm)
  tray=new Tray(icon.resize({width:24,height:24}))
  updateTray({state:'NoState'})
  tray.on('click',()=>trayAction('open','show'))
  app.on('second-instance',()=>trayAction('open','show'))
  app.on('before-quit',()=>{quitting=true;transfer?.abort()})
  win.on('close',e=>{if(!quitting&&app.isPackaged&&preferences.keepTray){e.preventDefault();win.hide()}})
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',e=>e.preventDefault())
  ipcMain.handle('net',async(event,op,value)=>{
    if(event.senderFrame!==win.webContents.mainFrame)return
    try{return await handle(op,value)}
    catch(e){
      if(e.message==='Invalid input')return {error:'内容格式不正确，请检查后重试。'}
      if(op==='unattended'||op==='dns')return {error:'设置未生效，请确认已连接并有权修改本机的网络设置。'}
      if(op==='account')return {error:'无法打开账号中心，请检查网络。'}
      if(op==='login'||op==='connect')return {error:'未获取到登录链接，请检查网络服务和控制服务器连接。'}
      return {error:op==='join'?'接入失败，请检查网络或重新获取一次性邀请码。':'无法操作网络引擎，请检查服务状态和本机授权。'}
    }
  })
  powerMonitor.on('resume',()=>{
    net.invalidate()
    if(!win.isDestroyed())win.webContents.send('network-resume')
  })
  win.loadFile('index.html')
})
app.on('window-all-closed',()=>app.quit())

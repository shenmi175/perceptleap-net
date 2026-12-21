const {execFile,spawn}=require('node:child_process')
const exec=require('node:util').promisify(execFile)
const path=require('node:path')
const {server}=require('./site')
function registration(url){
  const prefix=server+'/register/'
  return typeof url==='string'&&url.startsWith(prefix)&&/^hskey-authreq-[\w-]{24}$/.test(url.slice(prefix.length))?url:''
}
function binary(platform){
  return platform==='win32' ? path.win32.join(process.env.ProgramFiles||'C:\\Program Files','PerceptLeap Engine','tailscale.exe') : '/opt/perceptleap-net/engine/tailscale'
}
const network=require('./network')
function project(status,prefs){
  const snapshot=network.project(status,prefs)
  if(snapshot.state==='Foreign')return snapshot
  const auth=snapshot.state==='NeedsLogin'?registration(status.AuthURL):''
  return {...snapshot,auth}
}
function loginOutput(proc){
  return new Promise((resolve,reject)=>{
    let output=''
    proc.child.stdout.on('data',chunk=>{
      output+=chunk
      for(const match of output.matchAll(/"AuthURL"\s*:\s*"([^"]+)"/g)){
        if(registration(match[1]))resolve(match[1])
      }
    })
    proc.then(()=>resolve(''),reject)
  })
}
// The notification subscription also holds the Windows local API session open.
// This watcher never changes unattended mode or retains the event stream.
function watchSession(executable,launch=spawn,retryMs=3000,changed){
  let child,timer,pulse,stopped=false
  function connect(){
    child=launch(executable,[...(changed&&process.platform==='linux'?['--socket=/run/perceptleap-net/engine.sock']:[]),'debug','watch-ipn'],{
      windowsHide:true,stdio:changed?['ignore','pipe','ignore']:'ignore',env:{...process.env,TS_NO_LOGS_NO_SUPPORT:'true'}})
    // Consume notifications as invalidations. Never store or forward the bus contents.
    if(changed)child.stdout.on('data',()=>{
      if(!stopped&&!pulse)pulse=setTimeout(()=>{pulse=null;if(!stopped)changed()},400)
    })
    child.once('error',()=>{}) // close follows a failed spawn
    child.once('close',()=>{
      child=null
      if(!stopped)timer=setTimeout(connect,retryMs)
    })
  }
  connect()
  return ()=>{stopped=true;clearTimeout(timer);clearTimeout(pulse);child?.kill()}
}
function engine(socket,execute=exec){
  let pendingLogin
  function start(...args){
    const endpoint=socket || (process.platform==='linux' ? '/run/perceptleap-net/engine.sock' : '')
    const prefix=endpoint?['--socket='+endpoint]:[]
    return execute(socket ? require('node:path').resolve(__dirname,'../.cache/linux-engine/tailscale') : binary(process.platform),[...prefix,...args],{
      windowsHide:true,timeout:args.includes('--json')&&args[0]==='up'?310000:18000,maxBuffer:4194304,env:{...process.env,TS_NO_LOGS_NO_SUPPORT:'true'}})
  }
  async function cli(...args){return (await start(...args)).stdout}
  const {status,invalidate}=network.reader(async()=>{
    const [p,s]=await Promise.all([cli('debug','prefs'),cli('status','--json')])
    return project(JSON.parse(s),JSON.parse(p))
  })
  async function checkDNS(ref){
    const snapshot=await status()
    const target=network.resolveDevice(snapshot,ref)
    if(!target)return {code:'unavailable'}
    const result=await network.compareDNS(snapshot,ref,await network.diagnose(snapshot,ref))
    const after=await status()
    const device=network.resolveDevice(after,ref)
    if(!device || after.self?.nodeId!==snapshot.self?.nodeId || after.stale || JSON.stringify(device.addresses)!==JSON.stringify(target.addresses)
      || device.dns!==target.dns || after.dnsEnabled!==snapshot.dnsEnabled
      || after.suffix!==snapshot.suffix || after.magicDNS!==snapshot.magicDNS)return {code:'unavailable'}
    return result
  }
  async function action(type,value,before){
    invalidate()
    try{return await run(type,value,before)}finally{invalidate()}
  }
  async function run(type,value,before){
    const s=before||await status()
    if(type==='disconnect' && ['Running','Starting'].includes(s.state)) return cli('down')
    if(type==='unattended'&&process.platform==='win32'&&s.state==='Running'&&typeof value==='boolean')
      return cli('set','--unattended='+value)
    if(type==='dns'&&s.state==='Running'&&typeof value==='boolean')
      return cli('set','--accept-dns='+value)
    // A bare up resumes the stored profile without resetting DNS or unattended preferences.
    if(type==='connect' && s.state==='Stopped' && s.siteId){
      await cli('up')
      return ''
    }
    if(type==='connect' && ['NeedsLogin','Stopped'].includes(s.state)){
      try {
        const proc=start('up','--json','--login-server='+server,'--timeout=5m',...(socket?['--hostname=plnet-check-a']:[]))
        pendingLogin=proc.child
        proc.child.once('close',()=>{if(pendingLogin===proc.child)pendingLogin=null})
        // Bound the wait for a URL separately from the interactive sign-in.
        const deadline=setTimeout(()=>proc.child.kill(),20000)
        try{return await loginOutput(proc)}finally{clearTimeout(deadline)}
      }catch(e){ const url=(await status()).auth; if(!url)throw e; return url }
    }
    throw Error('Unavailable')
  }
  const probe=require('./overview/probe').connectionTest(status,cli)
  return {status,action,checkDNS,probe,service:require('./devices/service').serviceCheck(status),invalidate,rebind:()=>cli('debug','rebind'),close:()=>pendingLogin?.kill()}
}
module.exports={watchSession,loginOutput,binary,project,engine,server}

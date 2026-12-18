const {execFile,spawn}=require('node:child_process')
const exec=require('node:util').promisify(execFile)
const fs=require('node:fs/promises')
const os=require('node:os')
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
// Keep the Windows user's local API session open between short CLI calls.
// This watcher never changes unattended mode or retains the event stream.
function watchSession(executable,launch=spawn,retryMs=3000){
  let child,timer,stopped=false
  function connect(){
    child=launch(executable,['debug','watch-ipn'],{
      windowsHide:true,stdio:'ignore',env:{...process.env,TS_NO_LOGS_NO_SUPPORT:'true'}})
    child.once('error',()=>{}) // close follows a failed spawn
    child.once('close',()=>{
      child=null
      if(!stopped)timer=setTimeout(connect,retryMs)
    })
  }
  connect()
  return ()=>{stopped=true;clearTimeout(timer);child?.kill()}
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
    const result=await network.diagnose(snapshot,ref)
    const after=await status()
    const device=network.resolveDevice(after,ref)
    if(!device || JSON.stringify(device.addresses)!==JSON.stringify(target.addresses)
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
    if(type==='join' && ['NeedsLogin','Stopped','NeedsMachineAuth'].includes(s.state)){
      if(!/^hskey-auth-[\w-]{24,160}$/.test(value))throw Error('Invalid input')
      const dir=await fs.mkdtemp(path.join(os.tmpdir(),'plnet-'))
      const file=path.join(dir,'invite')
      try {
        await fs.writeFile(file,value,{mode:0o600,flag:'wx'})
        await cli('up','--login-server='+server,'--auth-key=file:'+file,'--timeout=14s',...(socket?['--hostname=plnet-check-invite']:[]))
        if((await status()).state!=='Running')throw Error('Join failed')
        return
      }finally{await fs.rm(dir,{recursive:true,force:true})}
    }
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
      }catch(e){ if(!(await status()).auth) throw e }
    }
    throw Error('Unavailable')
  }
  const probe=require('./overview/probe').connectionTest(status,cli)
  return {status,action,checkDNS,probe,invalidate,close:()=>pendingLogin?.kill()}
}
module.exports={watchSession,loginOutput,binary,project,engine,server}

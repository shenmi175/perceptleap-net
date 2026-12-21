// Opt-in integration check against the signed public release, in a disposable Electron profile.
const {app,session}=require('electron')
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs/promises')
const updates=require('../desktop/updates')
const {withFallback,proxyRoute}=require('../desktop/update-route')
async function run(){
  if(process.argv.includes('--system')){
    const proxy=new URL(process.env.https_proxy||process.env.HTTPS_PROXY)
    assert.equal(proxy.protocol,'http:')
    for(const name of Object.keys(process.env))if(/_proxy$/i.test(name))delete process.env[name]
    await session.fromPartition('isletlink-updates',{cache:false}).setProxy({mode:'fixed_servers',proxyRules:proxy.host})
  }
  let attempts=0
  const routes={
    direct:()=>{throw Object.assign(Error('simulated offline'),{code:'ENETUNREACH'})},
    proxy:(...args)=>{attempts++;return proxyRoute(...args)}
  }
  const signal=AbortSignal.timeout(180000)
  const release=await withFallback('https://github.com/shenmi175/perceptleap-net/releases/latest/download/update.json',
    signal,updates.trusted,async res=>{
      let body=''
      for await(const chunk of res)body+=chunk
      return updates.verify(body,'0.0.0',process.platform)
    },routes)
  assert.equal(attempts,1)
  console.log('Verified manifest',release.latest)
  if(process.argv.includes('--download')){
    const file=await updates.download(release,app.getPath('temp'),signal,()=>{},undefined,process.platform,routes)
    try{
      assert.equal(attempts,2)
      assert.equal((await fs.stat(file)).size,release.size)
      console.log('Verified installer',release.size)
    }finally{await fs.rm(path.dirname(file),{recursive:true,force:true})}
  }
}
app.whenReady().then(run).then(()=>app.exit(0),e=>{console.error(e.message,e.code);app.exit(1)})

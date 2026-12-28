const {withFallback}=require('./update-route')
const crypto=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const {pipeline}=require('node:stream/promises')
const {Transform}=require('node:stream')
const base='https://github.com/shenmi175/perceptleap-net/releases/'
const files={win32:'PerceptLeap-Net-Setup-x64.exe',linux:'perceptleap-net_amd64.deb'}
const publicKey=fs.readFileSync(path.join(__dirname,'update-public.pem'))
function parts(v){
  if(typeof v!=='string'||!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v))throw Error('Invalid version')
  return v.split('.').map(Number)
}
function compare(current,latest){
  const a=parts(current),b=parts(latest)
  for(let i=0;i<3;i++)if(a[i]!==b[i])return b[i]>a[i]
  return false
}
function trusted(url){
  const u=new URL(url)
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
    ((u.hostname==='github.com'&&url.startsWith(base))||
    ['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(u.hostname))
}
function verify(body,current,platform,key=publicKey){
  const {payload,signature}=JSON.parse(body)
  const data=Buffer.from(payload,'base64')
  if(!crypto.verify(null,data,key,Buffer.from(signature,'base64')))throw Error('Invalid signature')
  const {name,version,assets}=JSON.parse(data)
  const file=platform==='android'?'IsletLink-Android-'+version+'-arm64.apk':files[platform],asset=assets?.[file]
  if(name!=='perceptleap-net'||!file||!Number.isSafeInteger(asset?.size)||asset.size<=0||
    asset.size>850*1024*1024||!/^[a-f0-9]{64}$/.test(asset.sha256))throw Error('Invalid manifest')
  return {available:compare(current,version),latest:version,file,size:asset.size,sha256:asset.sha256}
}
async function check(current,platform=process.platform,signal=AbortSignal.timeout(30000),routes){
  return withFallback(base+'latest/download/update.json',signal,trusted,async res=>{
    let body=''
    for await(const chunk of res){
      body+=chunk
      if(body.length>16384)throw Object.assign(Error('Manifest too large'),{code:'ISLET_UPDATE_MANIFEST'})
    }
    try{return verify(body,current,platform)}
    catch(cause){throw Object.assign(Error('Invalid manifest',{cause}),{code:'ISLET_UPDATE_MANIFEST'})}
  },routes)
}
async function download(release,dir,signal,progress,get,platform=process.platform,routes){
  const {latest,file,size,sha256}=release
  if(!release.available||file!==(platform==='android'?'IsletLink-Android-'+latest+'-arm64.apk':files[platform]))throw Error('Wrong platform')
  const url=base+'download/v'+latest+'/'+file
  async function save(res){
    const root=await fs.promises.mkdtemp(path.join(dir,'perceptleap-update-'))
    const target=path.join(root,file)
    try{
      if(res.headers['content-length']&&Number(res.headers['content-length'])!==size){
        res.destroy()
        throw Error('Invalid size')
      }
      let count=0,last=-1
      const hash=crypto.createHash('sha256')
      const meter=new Transform({transform(chunk,enc,done){
        count+=chunk.length
        if(count>size)return done(Error('Excess data'))
        hash.update(chunk)
        const pct=Math.floor(count*100/size)
        if(pct!==last){progress(pct);last=pct}
        done(null,chunk)
      }})
      await pipeline(res,meter,fs.createWriteStream(target,{flags:'wx',mode:0o600}),{signal})
      if(count!==size||hash.digest('hex')!==sha256)throw Error('Invalid download')
      return target
    }catch(e){
      await fs.promises.rm(root,{recursive:true,force:true})
      throw e
    }
  }
  if(get)return save(await get(url,signal))
  return withFallback(url,signal,trusted,save,routes)
}
const invalidResponse=error=>['ISLET_UPDATE_MANIFEST','ISLET_UPDATE_URL','ERR_INVALID_URL'].includes(error?.code)
module.exports={files,compare,check,verify,download,trusted,invalidResponse}

const https=require('node:https')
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
async function request(url,signal,hops=0){
  if(hops>4||!trusted(url))throw Error('Unexpected update URL')
  const res=await new Promise((resolve,reject)=>{
    https.get(url,{signal},resolve).on('error',reject)
  })
  if(res.statusCode===200)return res
  res.destroy()
  if(![301,302,303,307,308].includes(res.statusCode)||!res.headers.location)throw Error('Release unavailable')
  return request(new URL(res.headers.location,url).href,signal,hops+1)
}
function verify(body,current,platform,key=publicKey){
  const {payload,signature}=JSON.parse(body)
  const data=Buffer.from(payload,'base64')
  if(!crypto.verify(null,data,key,Buffer.from(signature,'base64')))throw Error('Invalid signature')
  const {name,version,assets}=JSON.parse(data)
  const file=files[platform],asset=assets?.[file]
  if(name!=='perceptleap-net'||!file||!Number.isSafeInteger(asset?.size)||asset.size<=0||
    asset.size>850*1024*1024||!/^[a-f0-9]{64}$/.test(asset.sha256))throw Error('Invalid manifest')
  return {available:compare(current,version),latest:version,file,size:asset.size,sha256:asset.sha256}
}
async function check(current,platform=process.platform){
  const res=await request(base+'latest/download/update.json',AbortSignal.timeout(18000))
  let body=''
  for await(const chunk of res){
    body+=chunk
    if(body.length>16384)throw Error('Manifest too large')
  }
  return verify(body,current,platform)
}
async function download(release,dir,signal,progress,get=request,platform=process.platform){
  const {latest,file,size,sha256}=release
  if(!release.available||file!==files[platform])throw Error('Wrong platform')
  const root=await fs.promises.mkdtemp(path.join(dir,'perceptleap-update-'))
  const target=path.join(root,file)
  try{
    const res=await get(base+'download/v'+latest+'/'+file,signal)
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
module.exports={files,compare,check,verify,download,trusted}

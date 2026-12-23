const fs=require('node:fs')
const crypto=require('node:crypto')
const {name,version}=require('../desktop/package.json')
const {files,verify}=require('../desktop/updates')
const path=require('node:path')
const dir=process.argv[3]||'dist'
const clients={...files,android:'IsletLink-Android-'+version+'-arm64.apk'}
;(async()=>{
  const assets={}
  for(const file of Object.values(clients)){
    const hash=crypto.createHash('sha256')
    let size=0
    for await(const chunk of fs.createReadStream(path.join(dir,file))){size+=chunk.length;hash.update(chunk)}
    assets[file]={size,sha256:hash.digest('hex')}
  }
  const data=Buffer.from(JSON.stringify({name,version,assets}))
  const signature=crypto.sign(null,data,fs.readFileSync(process.argv[2])).toString('base64')
  const body=JSON.stringify({payload:data.toString('base64'),signature})
  for(const platform of Object.keys(clients))verify(body,'0.0.0',platform)
  fs.writeFileSync(path.join(dir,'update.json'),body+'\n')
})().catch(e=>{console.error(e.message);process.exitCode=1})

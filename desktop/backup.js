const L=require('./i18n')
// Recovery passwords stay in the desktop process. Never forward the renderer object.
const crypto=require('node:crypto')
const asyncCall=require('node:util').promisify
const fs=require('node:fs/promises')
const {request}=require('./devices/client')
const derive=(password,salt)=>asyncCall(crypto.scrypt)(password,salt,32,{N:131072,r:8,p:1,maxmem:192*1024*1024})
async function protect(password){
  if(typeof password!=='string'||password.trim().length<16||password.length>256)throw Error('Invalid input')
  const {privateKey,publicKey}=await asyncCall(crypto.generateKeyPair)('rsa',{modulusLength:3072})
  const pub=publicKey.export({type:'spki',format:'der'})
  const salt=crypto.randomBytes(16),iv=crypto.randomBytes(12)
  const key=await derive(password,salt)
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv)
  const data=Buffer.concat([cipher.update(privateKey.export({type:'pkcs8',format:'der'})),cipher.final()])
  const tag=cipher.getAuthTag()
  const check=crypto.createDecipheriv('aes-256-gcm',key,iv)
  check.setAuthTag(tag)
  const recovered=crypto.createPrivateKey({key:Buffer.concat([check.update(data),check.final()]),format:'der',type:'pkcs8'})
  if(!crypto.createPublicKey(recovered).equals(publicKey))throw Error('Key verification')
  return {pub:pub.toString('base64'),wrapped:Buffer.concat([salt,iv,tag,data]).toString('base64')}
}
let busy=false,lastSession
async function handle(value,auth,confirm,dialog,win){
  if(busy)return {error:L('backup.busy')}
  const {op,id,revision,enabled,keep,period,time,password,warning}=value
  if(!['status','save','manual','check','export'].includes(op))throw Error('Invalid input')
  busy=true
  try{
    const cmd={action:'backup',op,id,revision,enabled,keep,period,time}
    const sensitive=['save','manual','export'].includes(op)
    if(sensitive&&!await confirm({save:L('backup.confirmSchedule'),manual:L('backup.confirmCreate'),export:L('backup.confirmExport')}[op],
      L('backup.confirmHint',{warning:warning||''})))return {cancel:true}
    if(password&&['save','manual'].includes(op))cmd.keys=await protect(password)
    const session=sensitive||value.login?await auth.stepUp():lastSession||auth.partition
    if(!session)return {cancel:true}
    const result=await request(session,cmd)
    if(result.ok)lastSession=session
    else lastSession=null
    if(!result.ok||op!=='export')return result
    const bytes=Buffer.from(result.blob,'base64')
    if(crypto.createHash('sha256').update(bytes).digest('hex')!==result.sha256)throw Error('Checksum')
    const file=await dialog.showSaveDialog(win,{defaultPath:'isletlink-'+id+'.ilb'})
    if(file.canceled)return {cancel:true}
    await fs.writeFile(file.filePath,bytes,{mode:0o600,flag:'wx'})
    return {ok:true,saved:true}
  }finally{busy=false}
}
module.exports={protect,handle,clear:()=>{lastSession=null}}

const fs=require('node:fs')
const path=require('node:path')
const defaults={network:'net.example.com',identity:'auth.example.com'}
function validate({network,identity}){
  for(const host of [network,identity]){
    if(typeof host!=='string'||host.length>253||!host.includes('.')||
       !host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
      throw Error('Invalid site')
  }
  if(network===identity)throw Error('Invalid site')
  return {server:'https://'+network,issuer:'https://'+identity}
}
function read(){
  if(!process.versions.electron||process.defaultApp)return validate(defaults)
  const file=process.platform==='win32'
    ? path.join(process.env.ProgramFiles,'PerceptLeap Engine','site.json')
    : '/etc/perceptleap-net/site.json'
  if(fs.existsSync(file))return validate(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')))
  return validate(defaults)
}
module.exports={...read(),validate}

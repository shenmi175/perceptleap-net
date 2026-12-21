const fs=require('node:fs')
const path=require('node:path')
function validate({network,identity}){
  for(const host of [network,identity]){
    if(typeof host!=='string'||host.length>253||!host.includes('.')||
       !host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
      throw Error('Invalid site')
  }
  if(network===identity)throw Error('Invalid site')
  return {server:'https://'+network,issuer:'https://'+identity}
}
function checked(names){
  const site=validate(names)
  for(const host of [names.network,names.identity]){
    if(host.endsWith('.example.com')||!/\.[a-z]{2,63}$/.test(host))throw Error('Invalid DNS name')
  }
  return site
}
function parse(file){
  const data=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
  const site=checked(data)
  if(Object.hasOwn(data,'fingerprint')){
    if(typeof data.fingerprint!=='string'||!(/^[a-f0-9]{64}$/).test(data.fingerprint))throw Error('Invalid fingerprint')
    site.fingerprint=data.fingerprint
  }
  return site
}
function hostname(value){
  if(typeof value!=='string')throw Error('Invalid server')
  const host=value.trim().toLowerCase().replace(/^https:\/\//,'').replace(/\/$/,'')
  if(host.length>253||host.endsWith('.example.com')||!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))
    throw Error('Invalid server')
  return host
}
function fromInput({network,identity}){
  return checked({network:hostname(network),identity:hostname(identity)})
}
function read(){
  if(!process.versions.electron||process.defaultApp){
    if(process.env.PLNET_TEST_SOCKET&&process.env.PLNET_TEST_SITE)return parse(process.env.PLNET_TEST_SITE)
    return validate(require('../config.example.json'))
  }
  const file=process.platform==='win32'
    ? path.join(process.env.ProgramFiles,'PerceptLeap Engine','site.json')
    : '/etc/perceptleap-net/site.json'
  if(!fs.existsSync(file))return {}
  try{return parse(file)}catch{return {invalid:true}}
}
module.exports={...read(),validate,parse,fromInput,hostname}

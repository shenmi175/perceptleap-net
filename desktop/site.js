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
  return checked(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')))
}
function fromCode(value){
  if(typeof value!=='string')throw Error('Invalid site code')
  const match=/^islet:([a-z0-9.-]+)\/([a-z0-9.-]+)$/.exec(value.trim())
  if(!match)throw Error('Invalid site code')
  return checked({network:match[1],identity:match[2]})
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
module.exports={...read(),validate,parse,fromCode}

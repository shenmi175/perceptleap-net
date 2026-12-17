const https=require('node:https')
const endpoint='https://raw.githubusercontent.com/shenmi175/perceptleap-net/main/desktop/package.json'
function parts(v){
  if(typeof v!=='string'||!/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v))throw Error('Invalid version')
  return v.split('.').map(Number)
}
function compare(current,latest){
  const a=parts(current),b=parts(latest)
  for(let i=0;i<3;i++)if(a[i]!==b[i])return b[i]>a[i]
  return false
}
function check(current,get=https.get){
  return new Promise((resolve,reject)=>{
    const req=get(endpoint,{signal:AbortSignal.timeout(10000),headers:{Accept:'application/json, text/plain'}},res=>{
      res.on('error',reject)
      if(res.statusCode!==200||!/^(?:application\/json|text\/plain)(?:;|$)/i.test(res.headers['content-type']||'')){
        res.destroy()
        return reject(Error('Unexpected update response'))
      }
      let body=''
      res.setEncoding('utf8')
      res.on('data',chunk=>{
        body+=chunk
        if(body.length>4096){reject(Error('Manifest too large'));res.destroy()}
      })
      res.on('end',()=>{
        try{
          const {name,version}=JSON.parse(body)
          if(name!=='perceptleap-net')throw Error('Unexpected product')
          resolve({latest:version,available:compare(current,version)})
        }catch(e){reject(e)}
      })
    })
    req.on('error',reject)
  })
}
module.exports={check,compare,endpoint}

const {createHash,createPublicKey,randomBytes,verify}=require('node:crypto')
const {fromInput,hostname}=require('./site')

function verifySite(raw,network,nonce,pin){
  const {payload,key,signature}=JSON.parse(raw)
  const der=Buffer.from(key,'base64')
  const publicKey=createPublicKey({key:der,format:'der',type:'spki'})
  if(publicKey.asymmetricKeyType!=='ed25519'||!publicKey.export({format:'der',type:'spki'}).equals(der)||
     typeof payload!=='string'||!verify(null,Buffer.from(payload),publicKey,Buffer.from(signature,'base64')))
    throw Error('signature')
  const fingerprint=createHash('sha256').update(der).digest('hex')
  if(pin&&pin!==fingerprint)throw Error('mismatch')
  const data=JSON.parse(payload)
  if(data.version!==1||data.network!==network||data.nonce!==nonce||typeof data.enrolled!=='boolean')throw Error('binding')
  const config=fromInput(data)
  if(config.issuer!=='https://'+data.identity)throw Error('issuer')
  if(!pin&&!data.enrolled)throw Error('first')
  return {...config,fingerprint,enrolled:data.enrolled,pairVersion:data.capabilities?.pair??1}
}
async function request(url){
  const res=await fetch(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(8000)})
  if(!res.ok||!res.headers.get('content-type')?.startsWith('application/json'))throw Error('service')
  let size=0
  const chunks=[]
  for await(const chunk of res.body){
    if((size+=chunk.length)>4096)throw Error('size')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString()
}
async function discover(network,pin,read=request){
  const host=hostname(network)
  const nonce=randomBytes(32).toString('hex')
  const raw=await read('https://'+host+'/_islet/devices/discovery?nonce='+nonce)
  return verifySite(raw,host,nonce,pin)
}

// A bare username has no routing information. Only the domain leaves this step.
function loginTarget(input){
  if(input?.mode==='initialize'){
    const pin=input.fingerprint?.trim().toLowerCase()
    if(!/^[a-f0-9]{64}$/.test(pin))throw Error('pin')
    return {network:input.network,pin}
  }
  const match=typeof input?.account==='string'&&/^[^@\s/]{1,128}@([a-zA-Z0-9.-]{1,253})$/.exec(input.account.trim())
  if(!match)throw Error('account')
  return {network:match[1]}
}
module.exports={discover,verifySite,loginTarget}

import {createHash,createPrivateKey,createPublicKey,generateKeyPairSync,sign} from 'node:crypto'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {ensure} from './inventory.mjs'

// One durable key per deployment. Never regenerate a damaged or missing enrolled key.
export function discovery(origin,issuer,directory){
  const network=new URL(origin).hostname,identity=new URL(issuer).hostname
  const file=directory+'/site-key.pem',marker=directory+'/site-enrolled'
  if(!existsSync(file)){
    if(existsSync(marker))throw Error('Restore the enrolled site key')
    const {privateKey}=generateKeyPairSync('ed25519')
    writeFileSync(file,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'})
  }
  const key=createPrivateKey(readFileSync(file))
  if(key.asymmetricKeyType!=='ed25519')throw Error('Invalid site key')
  const der=createPublicKey(key).export({type:'spki',format:'der'})
  const fingerprint=createHash('sha256').update(der).digest('hex')
  const binding=JSON.stringify([network,identity,fingerprint])
  let enrolled=existsSync(marker)
  if(enrolled&&readFileSync(marker,'utf8')!==binding)throw Error('Site binding changed')
  return {
    fingerprint,
    describe(nonce){
      ensure(typeof nonce==='string'&&/^[a-f0-9]{64}$/.test(nonce))
      const payload=JSON.stringify({version:1,network,identity,enrolled,nonce,capabilities:{directory:1,pair:2,android:true,receiptSeconds:300}})
      return {payload,key:der.toString('base64'),signature:sign(null,Buffer.from(payload),key).toString('base64')}
    },
    enroll(pin,id,devices){
      ensure(pin===fingerprint&&typeof id==='string'&&devices.some(n=>n.id===id&&n.online),403,'forbidden')
      if(!enrolled){
        writeFileSync(marker,binding,{flag:'wx',mode:0o600})
        enrolled=true
      }
      return {ok:true}
    }
  }
}

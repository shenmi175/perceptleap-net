const {generateKeyPairSync,createPrivateKey,createPublicKey,sign,randomBytes}=require('node:crypto')
function generate(){
 return generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}).toString()
}
function publicKey(key){
 return createPublicKey(key).export({type:'spki',format:'der'}).toString('base64')
}
function proof(key,origin,command){
 const payload=JSON.stringify({...command,origin,time:Date.now(),nonce:randomBytes(24).toString('hex')})
 return {pub:publicKey(key),payload,signature:sign(null,Buffer.from(payload),createPrivateKey(key)).toString('base64')}
}
function parsePair({target,code}){
 target=String(target).trim().replace(/[\u200B\uFEFF]/g,'')
 if(/^isletlink:\/\/pair\//i.test(target)&&!target.includes('#'))throw Error('incomplete')
 const group=/^([a-z0-9.-]+)\/([2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4}-?[2-9A-HJ-NP-Z]{4})$/i.exec(target)
 if(group)return {network:group[1].toLowerCase(),number:'000000000',code:group[2].replaceAll('-','').toUpperCase()}
 const link=/^isletlink:\/\/pair\/([a-z0-9.-]+)\/(\d{9})\/([a-f0-9]{64})#([0-9]{6}|[A-Z2-9]{8})$/i.exec(target)
 const manual=/^(\d{9})@([a-zA-Z0-9.-]+)$/.exec(String(target).trim())
 if(!link&&!manual)throw Error('pairFormat')
 const value=link?link[4].toUpperCase():String(code).toUpperCase().replace(/[-\s]/g,'')
 if(!/^(?:[0-9]{6}|[2-9A-HJ-NP-Z]{8})$/.test(value))throw Error('pairFormat')
 return {network:link?link[1].toLowerCase():manual[2].toLowerCase(),number:link?link[2]:manual[1],pin:link?.[3].toLowerCase(),code:value}
}
module.exports={generate,publicKey,proof,parsePair}

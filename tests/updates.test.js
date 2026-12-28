const test=require('node:test')
const assert=require('node:assert/strict')
const {Readable}=require('node:stream')
const {compare,files,verify,download,trusted}=require('../desktop/updates')
const {validate}=require('../desktop/site')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {generateKeyPairSync,sign,createHash}=require('node:crypto')
const {publicKey,privateKey}=generateKeyPairSync('ed25519')
const content=Buffer.from('test-only')
const file=files[process.platform]
const bytes=Buffer.from(JSON.stringify({name:'perceptleap-net',version:'0.5.0',
  assets:{[file]:{sha256:createHash('sha256').update(content).digest('hex'),size:content.length}}}))
const signed={payload:bytes.toString('base64'),signature:sign(null,bytes,privateKey).toString('base64')}
const release=verify(JSON.stringify(signed),'0.4.6',process.platform,publicKey)
test('allow only newer signed versions',()=>{
 assert.ok(compare('0.4.9','0.4.10'))
 assert.equal(verify(JSON.stringify(signed),'0.5.0',process.platform,publicKey).available,false)
 assert.equal(verify(JSON.stringify(signed),'0.6.0',process.platform,publicKey).available,false)
 assert.throws(()=>verify(JSON.stringify({...signed,payload:'e30='}),'0.4.6',process.platform,publicKey))
 assert.throws(()=>verify(JSON.stringify(signed),'0.4.6',process.platform))
})
test('reject foreign download locations',()=>{
 for(const url of ['http://github.com/shenmi175/perceptleap-net/releases/','https://github.com/other/repo','https://release-assets.githubusercontent.com.evil.org/','https://user@objects.githubusercontent.com/'])assert.equal(trusted(url),false)
 assert.ok(trusted('https://release-assets.githubusercontent.com/path?test'))
})
test('download integrity, progress and cleanup',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'test-pl-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const get=chunk=>async()=>Object.assign(Readable.from([chunk]),{headers:{}})
 for(const chunk of [Buffer.from('bad-only!'),Buffer.from('too long payload'),Buffer.from('bad')]){
   await assert.rejects(download(release,dir,new AbortController().signal,()=>{},get(chunk)))
   assert.deepEqual(fs.readdirSync(dir),[])
 }
 const progress=[]
 const output=await download(release,dir,new AbortController().signal,p=>progress.push(p),get(content))
 assert.deepEqual(fs.readFileSync(output),content)
 assert.equal(progress.at(-1),100)
})
test('accept only deployment hostnames',()=>{
 assert.throws(()=>validate({network:'https://evil.test',identity:'auth.test'}))
 assert.throws(()=>validate({network:'vpn.test',identity:'evil.test/path'}))
 assert.equal(validate({network:'vpn.test',identity:'auth.test'}).server,'https://vpn.test')
})
test('another computer can receive a verified installer without running it',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'islet-client-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const platform=process.platform==='win32'?'linux':'win32'
 const other={...release,file:files[platform]}
 const get=async()=>Object.assign(Readable.from([content]),{headers:{}})
 await assert.rejects(download(other,dir,new AbortController().signal,()=>{},get),/platform/)
 const output=await download(other,dir,new AbortController().signal,()=>{},get,platform)
 assert.equal(path.basename(output),files[platform])
 assert.deepEqual(fs.readFileSync(output),content)
})

const {withFallback}=require('../desktop/update-route')
const url='https://github.com/shenmi175/perceptleap-net/releases/latest/download/update.json'
const ok=()=>Object.assign(Readable.from([content]),{headers:{},statusCode:200})
const reset=()=>Object.assign(Error('network reset'),{code:'ECONNRESET'})
test('only resolve proxy on network failure, once, even after direct timeout',async()=>{
 let calls=0
 const proxy=async()=>{calls++;return ok}
 const run=direct=>withFallback(url,new AbortController().signal,trusted,async r=>r.statusCode,{direct,proxy,timeout:20})
 assert.equal(await run(ok),200)
 assert.equal(calls,0)
 assert.equal(await run((_,signal)=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))),200)
 assert.equal(calls,1)
 await assert.rejects(withFallback(url,new AbortController().signal,trusted,()=>{},{
   direct:()=>{throw reset()},proxy:()=>{calls++;return ()=>{throw reset()}}
 }))
 assert.equal(calls,2)
})
test('never retry a certificate, signature, redirect or cancellation failure',async()=>{
 let calls=0
 const proxy=()=>{calls++;return ok}
 const controller=new AbortController()
 const run=(direct,consume=()=>{})=>withFallback(url,controller.signal,trusted,consume,{direct,proxy})
 await assert.rejects(run(()=>{throw Object.assign(Error('tls'),{code:'CERT_HAS_EXPIRED'})}))
 await assert.rejects(run(ok,()=>verify(JSON.stringify(signed),'0.4.6',process.platform)),/signature/)
 await assert.rejects(run(()=>Object.assign(ok(),{statusCode:302,headers:{location:'https://untrusted.test/'}})),/Unexpected/)
 await assert.rejects(run(()=>{controller.abort();throw reset()}))
 assert.equal(calls,0)
})
test('interrupted download retries with a fresh file, never retries corrupt bytes',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'route-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 let calls=0
 const proxy=async()=>{calls++;assert.deepEqual(fs.readdirSync(dir),[]);return ok}
 const run=direct=>download(release,dir,new AbortController().signal,()=>{},undefined,process.platform,{direct,proxy})
 await assert.rejects(run(()=>Object.assign(Readable.from(['!'.repeat(content.length)]),{headers:{},statusCode:200})),/Invalid download/)
 assert.equal(calls,0)
 const output=await run(()=>Object.assign(Readable.from((async function*(){yield content.subarray(0,2);throw reset()})()),{headers:{},statusCode:200}))
 assert.equal(calls,1)
 assert.deepEqual(fs.readFileSync(output),content)
 assert.equal(fs.readdirSync(dir).length,1)
})

test('Android uses a signed, version-specific APK entry',()=>{
 const file='IsletLink-Android-0.26.0-arm64.apk'
 const raw=Buffer.from(JSON.stringify({name:'perceptleap-net',version:'0.26.0',assets:{[file]:{size:123,sha256:'a'.repeat(64)}}}))
 const body=JSON.stringify({payload:raw.toString('base64'),signature:sign(null,raw,privateKey).toString('base64')})
 assert.equal(verify(body,'0.25.0','android',publicKey).file,file)
 assert.throws(()=>verify(body,'0.25.0','linux',publicKey))
 assert.throws(()=>verify(JSON.stringify(signed),'0.25.0','android',publicKey))
})

test('classify update failures by code even when diagnostic text changes',async()=>{
 const {check,invalidResponse}=require('../desktop/updates')
 assert.equal(invalidResponse(Error('Invalid signature')),false)
 assert.equal(invalidResponse({code:'ISLET_UPDATE_URL',message:'different wording'}),true)
 const response=body=>async()=>Object.assign(Readable.from([body]),{statusCode:200})
 for(const body of ['not-json','a'.repeat(16385),JSON.stringify(signed)]){
   await assert.rejects(check('0.5.0',process.platform,new AbortController().signal,{direct:response(body)}),invalidResponse)
 }
})

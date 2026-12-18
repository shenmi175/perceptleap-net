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

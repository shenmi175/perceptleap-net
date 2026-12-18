const test=require('node:test')
const assert=require('node:assert/strict')
const {manage}=require('../desktop/sessions')
const {fromCode}=require('../desktop/site')
test('site code contains only two valid hosts',()=>{
 assert.deepEqual(fromCode('islet:net.sample.test/auth.sample.test'),{server:'https://net.sample.test',issuer:'https://auth.sample.test'})
 for(const code of ['a/b','islet:net.test/net.test','islet:net.test/other.test?token=bad','islet:net.test/user@auth.test','islet:net.test/a.test/other','islet:net.test/192.0.2.1'])assert.throws(()=>fromCode(code))
})
test('only other sessions owned by current user can be revoked, recheck after confirmation',async()=>{
 const uuid=i=>String(i).repeat(32)
 const rows=[1,2,3].map(i=>({uuid:uuid(i),current:i===1,user:i===3?42:7,expires:'2099-01-01T00:00:00Z'}))
 const deleted=[]
 const partition={
   cookies:{get:async()=>[{name:'authentik_session',secure:true,httpOnly:true,expirationDate:2000000000},{name:'authentik_csrf',secure:true,value:'test'}]},
   fetch:async(url,options)=>{
     if(options.method==='DELETE'){deleted.push(url);return {status:204}}
     if(url.endsWith('/me/'))return Response.json({user:{pk:7,username:'me'}})
     return Response.json({results:rows})
   }
 }
 const result=await manage(partition)
 assert.equal(result.expires,2000000000000)
 assert.equal(result.sessions.length,1)
 assert(!JSON.stringify(result).includes(uuid(2)))
 const id=result.sessions[0].id
 for(const bad of [uuid(3),uuid(1)])assert((await manage(partition,bad,async()=>true)).error)
 assert((await manage(partition,id,async()=>false)).cancel)
 assert((await manage(partition,id,async()=>{rows[1].user=42;return true})).error)
 assert.equal(deleted.length,0)
 rows[1].user=7
 assert((await manage(partition,id,async()=>true)).ok)
 assert.equal(deleted.length,1)
 assert(deleted[0].endsWith('/'+uuid(2)+'/'))
})

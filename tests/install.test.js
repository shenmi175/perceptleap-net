const {test}=require('node:test')
const assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const {commands,sha256}=require('../desktop/fleet/install')
test('Agent commands pin the bootstrap and separate registration from Compose preview',()=>{
 const args=['https://net.test.org','cloud-one','private-apps','443=web:8443']
 const c=commands(...args)
 assert.match(sha256,/^[a-f0-9]{64}$/)
 assert.ok(c.online.includes(sha256))
 assert.equal(c.offline,'./serverctl deploy '+args.join(' '))
 assert.match(c.compose,/serverctl prepare .* compose.server.yaml config$/)
 for(const cmd of Object.values(c)){
  assert.doesNotMatch(cmd,/isl1-|auth.key/)
  assert.equal(spawnSync('bash',['-n','-c',cmd]).status,0)
 }
 for(let i=0;i<args.length;i++)assert.throws(()=>commands(...args.map((v,j)=>i===j?v+';false':v)))
})

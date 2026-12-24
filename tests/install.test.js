const {test}=require('node:test')
const assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
test('Agent accepts number and PIN with input retry',()=>{
 const r=spawnSync('bash',['tests/serverctl-retry.sh'],{encoding:'utf8'})
 assert.equal(r.status,0,r.stderr)
})

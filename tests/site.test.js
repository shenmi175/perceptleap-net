const assert=require('node:assert/strict')
const {fromInput}=require('../desktop/site')
const identity='login.test'
assert.deepEqual(fromInput({network:' HTTPS://VPN.test/ ',identity}),{
  server:'https://vpn.test',issuer:'https://login.test'
})
for(const network of [null,'','LOGIN.test','http://vpn.test','vpn.test/path','vpn.test:443','a@vpn.test',
  '127.0.0.1','vpn.test?key=a','vpn.test -NoProfile','vpn.example.com','vpn.test;start','-foo.test']){
  assert.throws(()=>fromInput({network,identity}))
}

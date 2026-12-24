const test=require('node:test')
const assert=require('node:assert/strict')
const {parsePair}=require('../desktop/pair-keys')
test('leading zero PIN works manually and in a link',()=>{
 const number='123456789',code='012345'
 const manual=parsePair({target:number+'@net.example.org',code:'012 345'})
 const link=parsePair({target:'isletlink://pair/net.example.org/'+number+'/'+'a'.repeat(64)+'#'+code})
 assert.equal(manual.code,code)
 assert.equal(link.code,code)
 assert.equal(link.number,manual.number)
})

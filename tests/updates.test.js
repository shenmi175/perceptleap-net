const test=require('node:test')
const assert=require('node:assert/strict')
const {Readable}=require('node:stream')
const {EventEmitter}=require('node:events')
const {check,compare}=require('../desktop/updates')
function reply(body,statusCode=200,type='application/json'){
  return (url,opts,cb)=>{
    assert.equal(url,'https://raw.githubusercontent.com/shenmi175/perceptleap-net/main/desktop/package.json')
    assert.deepEqual(opts.headers,{Accept:'application/json, text/plain'})
    cb(Object.assign(Readable.from([body]),{statusCode,headers:{'content-type':type}}))
    return new EventEmitter()
  }
}
test('compare stable versions numerically',()=>{
  assert.ok(compare('0.4.9','0.4.10'))
  assert.ok(!compare('0.5.0','0.4.10'))
  assert.ok(!compare('1.2.3','1.2.3'))
})
test('check only contacts the fixed public source without client metadata',async()=>{
  assert.deepEqual(await check('0.4.5',reply('{"name":"perceptleap-net","version":"0.4.6"}',200,'text/plain; charset=utf-8')),{latest:'0.4.6',available:true})
})
test('reject redirects, invalid or oversized responses',async()=>{
  for(const get of [reply('',302),reply('bad'),reply('{"name":"wrong","version":"1.0.0"}'),reply('{"version":"latest"}'),reply(' '.repeat(4100)),reply('{}',200,'text/html')])
    await assert.rejects(check('0.4.6',get))
})

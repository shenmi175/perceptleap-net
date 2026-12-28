import {test} from 'node:test'
import assert from 'node:assert/strict'
import {api} from '../http.mjs'
import {prefix} from '../session.mjs'
import {pageLanguage} from '../messages.mjs'

test('unsupported languages, malformed weights and order on the completion page',()=>{
  assert.equal(pageLanguage(),'zh-Hans')
  assert.equal(pageLanguage('fr, ZH-cn;q=0.2, en-AU;q=0.9'),'en')
  assert.equal(pageLanguage('zh-Hans,en'),'zh-Hans')
  assert.equal(pageLanguage('en;q=0, fr'),'zh-Hans')
  assert.equal(pageLanguage('en;q=1.1'),'zh-Hans')
  assert.equal(pageLanguage('ja, en-US'),'en')
})

test('localize only the authenticated browser confirmation, keep machine responses stable',async t=>{
  let checks=0
  const server=api('https://example.test',{subject(){checks++}})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>server.close())
  const request=(route,lang)=>fetch('http://127.0.0.1:'+server.address().port+prefix+route,{headers:{'accept-language':lang}})
  for(const [language,expected,text] of [['en-US','en',/close this window/],['zh-CN','zh-Hans',/关闭此窗口/]]){
    const response=await request('complete',language)
    assert.equal(response.headers.get('content-language'),expected)
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.match(await response.text(),text)
    assert.deepEqual(await (await request('health',language)).json(),{ok:true})
    assert.deepEqual(await (await request('missing',language)).json(),{error:'missing'})
  }
  assert.equal(checks,2)
})

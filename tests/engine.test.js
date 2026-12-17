const test=require('node:test')
const assert=require('node:assert/strict')
const {project,binary,server}=require('../desktop/engine')
test('platform binaries',()=>{
  assert.equal(binary('win32'),String.raw`C:\Program Files\PerceptLeap Engine\tailscale.exe`)
  assert.equal(binary('linux'),'/opt/perceptleap-net/engine/tailscale')
})
test('foreign networks stay private',()=>{
  const s=project({BackendState:'Running',Peer:{x:{HostName:'hidden'}}},{ControlURL:'https://other'})
  assert.deepEqual(s,{state:'Foreign',peers:[]})
})
test('register on private control only',()=>{
  const s={BackendState:'NeedsLogin',AuthURL:server+'/register/hskey-authreq-'+'a'.repeat(24)}
  assert.equal(project(s,{ControlURL:server}).auth,s.AuthURL)
  s.AuthURL='https://net.example.com.evil.example/register/abc'
  assert.equal(project(s,{ControlURL:server}).auth,'')
})
test('desktop shows only peers owned by the current user',()=>{
 const status={BackendState:'Running',Self:{UserID:2},Peer:{a:{UserID:2,HostName:'mine'},b:{UserID:3,HostName:'other'}}}
 assert.deepEqual(project(status,{ControlURL:server}).peers.map(n=>n.name),['mine'])
 delete status.Self.UserID
 assert.deepEqual(project(status,{ControlURL:server}).peers,[])
})
test('login opens only a complete private registration link before up exits',async()=>{
 const {loginOutput}=require('../desktop/engine')
 const {PassThrough}=require('node:stream')
 const stdout=new PassThrough()
 const proc=Object.assign(new Promise(()=>{}),{child:{stdout}})
 const result=loginOutput(proc)
 const url=server+'/register/hskey-authreq-'+'a'.repeat(24)
 stdout.write(JSON.stringify({AuthURL:url+'.other'}))
 stdout.write(JSON.stringify({AuthURL:url.replace('net.','foreign.')}))
 stdout.write('{"AuthURL":"'+url.slice(0,-1))
 stdout.write('a"}')
 assert.equal(await result,url)
})
test('identity window restricts origin, scheme and credentials',()=>{
 const {allowed,accountURL}=require('../desktop/auth')
 assert.ok(allowed(accountURL))
 assert.ok(allowed(server+'/oidc/callback?code=test'))
 for(const u of ['http://auth.example.com','https://auth.example.com.evil.org','https://user@net.example.com','https://net.example.com:444','file:///tmp/test','javascript:alert(1)','blob:'+server+'/x'])assert.equal(allowed(u),false)
})
test('running profile wins over a stale registration URL',()=>{
 const status={BackendState:'Running',AuthURL:server+'/register/hskey-authreq-'+'a'.repeat(24),Self:{UserID:42},User:{42:{LoginName:'example'}}}
 const result=project(status,{ControlURL:server})
 assert.equal(result.account,'example')
 assert.equal(result.auth,'')
})
test('Windows session watcher retries after an engine restart and stops on quit',async()=>{
 const {watchSession}=require('../desktop/engine')
 const {EventEmitter}=require('node:events')
 const children=[]
 const stop=watchSession('test',(app,args,opts)=>{
   assert.deepEqual(args,['debug','watch-ipn'])
   assert.equal(opts.stdio,'ignore')
   const child=new EventEmitter()
   child.kill=()=>child.emit('close')
   children.push(child)
   return child
 },1)
 children[0].emit('close')
 await new Promise(r=>setTimeout(r,20))
 assert.equal(children.length,2)
 stop()
 await new Promise(r=>setTimeout(r,20))
 assert.equal(children.length,2)
})

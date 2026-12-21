const test=require('node:test')
const assert=require('node:assert/strict')
const {menuModel}=require('../desktop/tray')
test('tray prioritizes live addresses, separates actions and exposes a pending restart',()=>{
 const log=[]
 const s={state:'Running',self:{ip:'100.64.0.1',dns:'pc.test'},peers:[{name:'old',ip:'100.64.0.2',online:false}],
   shared:[{name:'nas',ip:'100.64.0.3',online:true}]}
 const {tooltip,items}=menuModel(s,'0.8.1','0.8.2',(...args)=>log.push(args))
 assert.match(tooltip,/已连接.*0\.8\.1/)
 const click=name=>items.find(i=>i.label?.startsWith(name)).click()
 click('复制本机 IP');click('复制本机域名')
 items.find(i=>i.submenu).submenu[0].click()
 click('网络设备');click('添加设备');click('设置');click('检查更新');click('重启桌面')
 assert.deepEqual(log,[['copy',s.self.ip],['copy',s.self.dns],['copy','100.64.0.3'],
   ['open','devices'],['open','addDevice'],['open','settings'],['open','updates'],['restart','0.8.2']])
})
test('offline tray omits addresses and authentication URLs',()=>{
 for(const state of ['Foreign','Stopped','NeedsLogin','NoState',undefined]){
   const s={state,self:{ip:'old'},auth:state==='NeedsLogin'?'private':null}
   const result=menuModel(s,'0.8.1',null,()=>{})
   assert.doesNotMatch(JSON.stringify(result),/old|private|复制|断开连接|重启桌面/)
   assert(result.items.some(i=>i.label==='退出桌面程序'))
 }
})

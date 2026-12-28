const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const L=require('../desktop/i18n')
const {pathEvents,groupedEvents,matchesEvent,eventText,annotatePaths}=require('../desktop/overview/events')
const {model}=require('../desktop/overview/health')
const {menuModel}=require('../desktop/tray')
const lifetime=require('../desktop/lifetime')
const {bundles,legacy}=L.payload()
const zh=bundles['zh-Hans']
const params=s=>[...new Set([...s.matchAll(/\{(\w+)\}/g)].map(m=>m[1]))].sort()

test('every shipped locale has the same keys, placeholders and required plural forms',()=>{
 for(const [locale,messages] of Object.entries(bundles)){
   assert.deepEqual(Object.keys(messages).sort(),Object.keys(zh).sort(),locale)
   for(const [key,msg] of Object.entries(messages)){
     assert.equal(typeof msg,typeof zh[key],key)
     const forms=typeof msg==='object'?Object.values(msg):[msg]
     if(typeof msg==='object'){
       assert.deepEqual(Object.keys(msg).sort(),new Intl.PluralRules(locale).resolvedOptions().pluralCategories.sort(),key)
       assert.ok(params(msg.other).includes('count'),key)
     }
     for(const text of forms){
       assert.equal(typeof text,'string',key)
       assert.ok(text.trim().length||key==='common.brandSuffix',key)
       assert.deepEqual(params(text),params(zh[key].other||zh[key]),key)
       assert.doesNotMatch(text,/\{\d+\}/,key)
       if(locale==='en'&&key!=='language.search')assert.doesNotMatch(text,/\p{Script=Han}/u,key)
     }
   }
 }
 for(const key of Object.keys(legacy))assert.ok(L.has('events.'+key),key)
})

test('desktop labels, titles, search prompts and ARIA annotations use known resources',()=>{
 const root=path.join(__dirname,'../desktop')
 for(const file of fs.readdirSync(root,{recursive:true})){
   if(!/\.(?:js|css|html)$/.test(file)||file.startsWith('vendor'+path.sep))continue
   const body=fs.readFileSync(path.join(root,file),'utf8')
   assert.doesNotMatch(body,/\p{Script=Han}/u,file)
   for(const hit of body.matchAll(/(?:data-i18n(?:-title|-aria-label|-placeholder)?="|<!--i18n:|\bL\(')([a-z][\w.-]*\.[\w.-]+)(?="|-->|'[,)]|'\})/g)){
     const key=hit[1].replace(/--$/,'')
     assert.ok(L.has(key),file+' '+key)
   }
 }
})

test('system language, explicit setting and plural selection are independent of machine locale',t=>{
 t.after(()=>L.use('zh-Hans'))
 assert.equal(L.resolve('system',['qaa-ZZ','en_GB']),'en')
 assert.equal(L.resolve('system',['zh-CN','en-US']),'zh-Hans')
 assert.equal(L.resolve('en',['zh-CN']),'en')
 assert.equal(L.resolve('system',['qaa-ZZ']),'zh-Hans')
 assert.equal(L.valid('en-UK'),false)
 assert.equal(L.valid({} ),false)
 L.use('en')
 assert.equal(lifetime.deadline(86400000,0).text,'1 day left')
 assert.equal(lifetime.deadline(2*86400000,0).text,'2 days left')
 assert.equal(L('overview.onlineCount',{online:0,total:2}),'0 of 2 online')
 assert.equal(L('common.copyValue',{text:'<test> $& {name}'}),'Copy <test> $& {name}')
 assert.match(menuModel({state:'Stopped'},'1.0.0',null,()=>{}).tooltip,/Disconnected/)
 const health=()=>model({state:'Running'},{diagnosis:{phase:'limited',issue:{code:'dns'}}})
 assert.equal(health().title,'Private DNS limited')
 L.use('zh-Hans')
 assert.equal(health().title,'私网 DNS 配置受限')
 assert.equal(lifetime.deadline(86400000,0).text,'剩余 1 天')
})

test('an unchanged network snapshot relabels immediately without inferring a route',t=>{
 t.after(()=>L.use('zh-Hans'))
 const snapshot={state:'Running',peers:[{online:true,path:'direct'},{online:false,path:'unknown'}],
   shared:[{online:true,path:'relay',region:'SIN'},{online:true,path:'unknown',idle:true}]}
 for(const lang of ['en','zh-Hans','en']){
   L.use(lang)
   annotatePaths(snapshot)
   const routes=[...snapshot.peers,...snapshot.shared].map(n=>n.route)
   assert.deepEqual(routes,lang==='en'?['Direct','','Relay · SIN','Idle']:['直连','','中继 · SIN','空闲'])
   assert.equal(snapshot.shared[0].region,'SIN')
   assert.equal(snapshot.shared[1].path,'unknown')
 }
})

test('v1 and v2 history use semantic filters and grouping in either language',t=>{
 t.after(()=>L.use('zh-Hans'))
 const raw=[
   {at:1,event:'节点 abcd1234 · 直连'},
   {at:2,event:'节点 abcd1234 · 中继'},
   {at:3,event:'私网 DNS 配置异常'},
   {at:4,code:'issue.dns',severity:'error',event:'never display the v1 label'},
   {at:5,code:'resolved.dns',severity:'info',event:'异常'},
   {at:6,code:'peer.online',params:{peer:'abcdef12'},event:'x'},
   {at:7,code:'peer.online',params:{peer:'abc12345'},event:'x'},
   {at:8,code:'peer.online',params:{peer:'abc12345'},event:'other'},
   {at:9,code:'future.unknown',event:'future'},
   {at:10,event:'an unmapped old label'}
 ]
 const saved=JSON.stringify(raw)
 for(const lang of ['en','zh-Hans','en']){
   L.use(lang)
   const rows=pathEvents(raw)
   assert.deepEqual(rows.filter(r=>matchesEvent(r,'problem')).map(r=>r.at),[4,3])
   assert.deepEqual(rows.filter(r=>matchesEvent(r,'path')).map(r=>r.at),[2])
   assert.deepEqual(rows.filter(r=>matchesEvent(r,'device')).map(r=>r.at),[8,7,6,2])
   assert.equal(rows.at(-1).event,lang==='en'?'Device abcd1234 · Direct → Relay':'节点 abcd1234 · 直连 → 中继')
   assert.match(eventText(rows.at(-1),'Office PC'),/Office PC/)
   assert.equal(groupedEvents(rows).find(r=>r.at===8).count,2)
   assert.equal(rows[0].event,'an unmapped old label')
   assert.equal(rows[1].event,'future')
   assert.equal(JSON.stringify(raw),saved)
 }
})

test('every frozen v1 event renders like its structured equivalent in both languages',t=>{
 t.after(()=>L.use('zh-Hans'))
 const args={peer:'112233ff',from:'relay',to:'direct',path:'direct',port:'443'}
 for(const lang of ['en','zh-Hans']){
   L.use(lang)
   for(const [code,pattern] of Object.entries(legacy)){
     if(code.startsWith('path.')||code.startsWith('update.'))continue
     const event=pattern.replace(/\{(\w+)\}/g,(_,field)=>legacy['path.'+args[field]]||args[field])
     const raw=eventText({event})
     assert.equal(raw,eventText({code,params:args}),code)
     if(lang==='en')assert.doesNotMatch(raw,/\p{Script=Han}/u,code)
     assert.doesNotMatch(raw,/undefined|\{\w+\}/,code)
   }
 }
})

test('a third language loads from the manifest alone and incomplete translations fall back locally',t=>{
 const src=path.resolve(__dirname,'../desktop')
 const root=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'islet-locale-'))
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
 fs.copyFileSync(path.join(src,'i18n.js'),path.join(root,'i18n.js'))
 fs.copyFileSync(path.join(src,'../agent/legacy-events.json'),path.join(root,'legacy-events.json'))
 fs.cpSync(path.join(src,'locales'),path.join(root,'locales'),{recursive:true})
 const testTag='fr-x-islet-test'
 const manifest=path.join(root,'locales/manifest.json')
 fs.writeFileSync(manifest,JSON.stringify([...JSON.parse(fs.readFileSync(manifest)),testTag]))
 const folder=path.join(root,'locales',testTag)
 fs.mkdirSync(folder)
 fs.writeFileSync(path.join(folder,'language.json'),JSON.stringify({autonym:'Français'}))
 fs.writeFileSync(path.join(folder,'common.json'),JSON.stringify({
   copy:'Copier',
   minutesAgo:{one:'il y a {count} minute',other:'il y a {count} minutes'}
 }))
 const local=require(path.join(root,'i18n.js'))
 assert.equal(local.resolve('system',[testTag,'en-US']),testTag)
 const original=local.locale
 const menu=local.table(()=>({copy:local('common.copy')}))
 local.use(testTag)
 assert.equal(local('language.autonym'),'Français')
 assert.equal(menu.copy,'Copier')
 assert.equal(local('common.minutesAgo',{count:0}),'il y a 0 minute')
 assert.equal(local('common.minutesAgo',{count:2}),'il y a 2 minutes')
 assert.equal(local('common.settings'),zh['common.settings'])
 assert.equal(local('common.minutes',{count:2}),'2 分钟')
 assert.equal(local.fixed(1.5,2),'1,50')
 local.use('en')
 assert.equal(local.fixed(1.5,2),'1.50')
 assert.equal(menu.copy,'Copy')
 assert.equal(original,L.locale)
 assert.equal(L.valid(testTag),false)
})

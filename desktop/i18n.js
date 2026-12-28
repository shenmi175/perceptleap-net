// Both processes resolve the same semantic keys. Renderers receive plain local
// data once at startup. They cannot supply a file name or load a remote bundle.
;(function(){
 'use strict'
 const node=typeof module!=='undefined' && !!module.exports
 const fallback='zh-Hans'
 function load(){
   const fs=require('node:fs'),path=require('node:path')
   const bundles={}
   const manifest=require('./locales/manifest.json')
   for(const lang of manifest){
     if(typeof lang!=='string'||Intl.getCanonicalLocales(lang)[0]!==lang||Object.hasOwn(bundles,lang))throw Error('Invalid locale manifest')
     const dir=path.join(__dirname,'locales',lang)
     const messages=Object.create(null)
     for(const name of fs.readdirSync(dir).sort()){
       if(!/^[a-z][a-z0-9-]*\.json$/.test(name))continue
       const group=name.slice(0,-5)
       const file=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'))
       for(const [key,value] of Object.entries(file))messages[group+'.'+key]=value
     }
     bundles[lang]=messages
   }
   const packaged=path.join(__dirname,'legacy-events.json')
   const legacy=JSON.parse(fs.readFileSync(fs.existsSync(packaged)?packaged:path.join(__dirname,'../agent/legacy-events.json'),'utf8'))
   return {bundles,legacy,v1:require('./locales/legacy.v1.json'),locale:fallback}
 }
 const {bundles,legacy,v1,locale}=node?load():globalThis.isletLocales
 const languages=Object.keys(bundles)
 const listeners=new Set()
 const owns=(dict,key)=>Object.hasOwn(dict,key)
 function resolve(preference,preferred=[]){
   if(languages.includes(preference))return preference
   for(const value of preferred){
     if(typeof value!=='string')continue
     const tag=value.replaceAll('_','-').toLowerCase()
     const lang=languages.find(k=>k.toLowerCase()===tag)||languages.find(k=>k.split('-')[0]===tag.split('-')[0])
     if(lang)return lang
   }
   return fallback
 }
 const formats=new Map()
 let plurals,numbers,lists
 function use(language){
   const next=resolve(language)
   if(L.locale===next)return
   L.locale=next
   formats.clear()
   plurals=new Intl.PluralRules(next)
   numbers=new Intl.NumberFormat(next)
   lists=new Intl.ListFormat(next,{type:'unit',style:'short'})
   for(const fn of listeners)fn()
 }
 function L(key,values={}){
   const dict=bundles[L.locale]
   let msg=owns(dict,key)?dict[key]:owns(bundles[fallback],key)?bundles[fallback][key]:null
   if(msg==null)return key
   if(typeof msg==='object')msg=msg[plurals.select(values.count)]||msg.other
   return msg.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g,(_,name)=>{
     if(!owns(values,name)||values[name]==null)return ''
     return name==='count'&&typeof values.count==='number'?numbers.format(values.count):String(values[name])
   })
 }
 L.valid=choice=>choice==='system'||languages.includes(choice)
 L.has=key=>owns(bundles[fallback],key)
 L.resolve=resolve
 L.use=use
 L.number=(n,options)=>{
   if(!options)return numbers.format(n)
   const key=JSON.stringify(options)
   if(!formats.has(key))formats.set(key,new Intl.NumberFormat(L.locale,options))
   return formats.get(key).format(n)
 }
 L.fixed=(n,digits)=>L.number(n,{minimumFractionDigits:digits,maximumFractionDigits:digits})
 L.list=items=>lists.format(items.map(String))
 L.onChange=fn=>{listeners.add(fn);return ()=>listeners.delete(fn)}
 // Only for module-scope lookup tables. Preserve exported object identities.
 L.table=factory=>{
   const result=factory()
   L.onChange(()=>Object.assign(result,factory()))
   return result
 }
 L.legacy=legacy
 L.v1=v1
 use(locale)
 if(node){
   L.payload=()=>({bundles,legacy,v1,locale:L.locale})
   module.exports=L
   return
 }
 globalThis.L=L
 // Keep references to the initial text nodes only. Updates must never rebuild
 // controls or overwrite user input, SVGs and dynamic content in the same row.
 for(const select of document.querySelectorAll('select[data-language-choice]')){
   for(const tag of languages){
     const option=document.createElement('option')
     option.value=option.lang=tag
     option.textContent=bundles[tag]['language.autonym']||tag
     select.append(option)
   }
 }
 // Dynamic text on long-lived controls (progress, notices, toggle captions).
 // Keep parameters off the DOM and release them when a control disappears.
 const dynamic=new WeakMap()
 L.show=(node,key,args={})=>{
   const text=L(key,args)
   dynamic.set(node,{key,args,text})
   node.dataset.localeBound=''
   node.textContent=text
 }
 const bindings=[]
 function bind(target,key,attr){
   const text=()=>L(key)
   const write=value=>{if(attr)target.setAttribute(attr,value);else target.nodeValue=value}
   let last=text()
   write(last)
   bindings.push(()=>{
     if(!target.isConnected)return
     if((attr?target.getAttribute(attr):target.nodeValue)!==last)return
     last=text()
     write(last)
   })
 }
 for(const el of document.querySelectorAll('[data-i18n]')){
   const text=document.createTextNode('')
   el.prepend(text)
   bind(text,el.dataset.i18n)
 }
 for(const attr of ['title','placeholder','aria-label']){
   const name='data-i18n-'+attr
   for(const el of document.querySelectorAll('['+name+']'))bind(el,el.getAttribute(name),attr)
 }
 const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_COMMENT)
 const comments=[]
 while(walk.nextNode())if(walk.currentNode.data.startsWith('i18n:'))comments.push(walk.currentNode)
 for(const comment of comments){
   const text=document.createTextNode('')
   comment.replaceWith(text)
   bind(text,comment.data.slice(5))
 }
 document.documentElement.lang=L.locale
 L.onChange(()=>{
   document.documentElement.lang=L.locale
   for(const fn of bindings)fn()
   for(const node of document.querySelectorAll('[data-locale-bound]')){
     const entry=dynamic.get(node)
     if(entry&&node.textContent===entry.text)L.show(node,entry.key,entry.args)
     else{dynamic.delete(node);delete node.dataset.localeBound}
   }
 })
})()

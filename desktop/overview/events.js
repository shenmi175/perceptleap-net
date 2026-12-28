// The only parser for v1 history. It uses the frozen wire labels, never an
// active translation. New records (including unknown future codes) bypass it.
var L=typeof module==='undefined'?globalThis.L:require('../i18n')
const decodeLegacyEvent=(()=>{
 const formats=[],plain=new Map(),paths=new Map()
 for(const path of ['direct','relay','unknown'])paths.set(L.legacy['path.'+path],path)
 const escape=text=>text.replace(/[.*+?^$()|[\]\\]/g,'\\$&')
 for(const [code,label] of Object.entries(L.legacy)){
   if(code.startsWith('path.')||code.startsWith('update.'))continue
   if(!label.includes('{')){plain.set(label,code);continue}
   const keys=[]
   const pattern=label.split(/(\{\w+\})/).map(part=>{
     if(!part.startsWith('{'))return escape(part)
     const name=part.slice(1,-1)
     keys.push(name)
     return name==='peer'?'([a-f0-9]{8})':name==='port'?'([0-9]{1,5})':'('+[...paths.keys()].map(escape).join('|')+')'
   }).join('')
   formats.push({code,keys,pattern:new RegExp('^'+pattern+'$')})
 }
 return row=>{
   if(row.code||!row.event)return row
   if(plain.has(row.event))return {...row,code:plain.get(row.event)}
   for(const {code,keys,pattern} of formats){
     const hit=pattern.exec(row.event)
     if(!hit)continue
     const params=Object.fromEntries(keys.map((key,i)=>[key,paths.get(hit[i+1])||hit[i+1]]))
     return {...row,code,params}
   }
   return row
 }
})()
function matchesEvent(row,type){
 const {code='',severity}=decodeLegacyEvent(row)
 if(type==='path')return code==='peer.pathChanged'
 if(type==='device')return code.startsWith('peer.')||code.startsWith('device.')
 if(type!=='problem')return true
 if(severity)return ['warning','error'].includes(severity)
 return code.startsWith('issue.')||code.startsWith('failed.')||
   ['peer.unreachable','peer.portFailed','network.rebindFailed','device.expiring','dns.unverified',
    'probe.timeout','probe.failed','tcp.failed','dns.check','dns.partial'].includes(code)
}
function eventText(row,name){
 const {code,params={},event,count}=decodeLegacyEvent(row)
 const args={...params}
 if(name&&args.peer)args.peer=name
 for(const k of ['path','from','to']){
   if(args[k])args[k]=L.has('events.path.'+args[k])?L('events.path.'+args[k]):L('events.path.unknown')
 }
 const text=code&&L.has('events.'+code)?L('events.'+code,args):event||L('events.unknown')
 return count>1?L('events.count',{event:text,count}):text
}
function pathEvents(rows){
 const last=new Map(),visible=[]
 for(const item of [...rows].sort((a,b)=>a.at-b.at)){
   let row=decodeLegacyEvent(item)
   const {code,params={}}=row
   if(code==='peer.path'){
     const {peer,path}=params
     if(path==='unknown')continue
     const from=last.get(peer)
     last.set(peer,path)
     if(!from||from===path)continue
     row={...row,code:'peer.pathChanged',params:{peer,from,to:path}}
   }else if(['peer.online','peer.offline','peer.removed'].includes(code))last.delete(params.peer)
   else if(['network.online','network.stopped','network.changed','monitor.resumed'].includes(code))last.clear()
   visible.push({...row,event:eventText(row)})
 }
 return visible.reverse()
}
function groupedEvents(rows){
 const out=[],latest=new Map()
 for(const item of [...rows].sort((a,b)=>b.at-a.at)){
   const row=decodeLegacyEvent(item)
   const key=row.code?JSON.stringify([row.code,Object.entries(row.params||{}).sort(),row.severity]):row.event
   const prev=latest.get(key)
   if(prev&&prev.at-row.at<=300000){
     prev.count++
     prev.event=eventText({...row,count:prev.count})
   }else{
     const entry={...row,count:1,event:eventText(row)}
     latest.set(key,entry)
     out.push(entry)
   }
 }
 return out
}
function annotatePaths(s,meta){
 if(s.state!=='Running'||s.stale)return
 for(const n of [...s.peers||[],...s.shared||[]]){
   // Keep projected network state language-neutral until display, even for a
   // cached snapshot that arrived just before a live language change.
   n.route=''
   if(!n.online)continue
   if(n.path==='direct'){n.route=L('common.direct');continue}
   if(n.path==='relay'){n.route=n.region?L('devices.relay',{region:n.region}):L('common.relay');continue}
   if(n.path!=='unknown'||!n.idle)continue
   const last=meta?.lastPaths?.[n.nodeId]
   const path=last?.ip===n.ip&&last?.path
   n.route=path==='direct'?L('events.path.idleDirect'):path==='relay'?L('events.path.idleRelay'):L('events.path.idle')
 }
}
if(typeof module!=='undefined')module.exports={pathEvents,groupedEvents,annotatePaths,matchesEvent,eventText}

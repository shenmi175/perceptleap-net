// Keep raw timestamps for chart markers. Compact only the visible time range.
function pathEvents(rows){
 const last=new Map(),visible=[]
 for(const row of [...rows].sort((a,b)=>a.at-b.at)){
   const match=/^节点 ([a-f0-9]{8}) · (路径待确认|直连|中继)$/.exec(row.event)
   if(!match){
     const reset=/^节点 ([a-f0-9]{8}) (上线|离线|已移出网络视图)$/.exec(row.event)
     if(reset)last.delete(reset[1])
     if(['本机在线','已停止连接','网络接口变化','采集恢复，重新检查网络'].includes(row.event))last.clear()
     visible.push(row)
     continue
   }
   // Older clients logged idle/active as transitions. Preserve only real changes.
   const [,key,path]=match
   if(path==='路径待确认')continue
   const prev=last.get(key)
   last.set(key,path)
   if(prev&&prev!==path)visible.push({...row,event:'节点 '+key+' · '+prev+' → '+path})
 }
 return visible.reverse()
}
function groupedEvents(rows){
 const out=[],latest=new Map()
 for(const row of [...rows].sort((a,b)=>b.at-a.at)){
   const prev=latest.get(row.event)
   if(prev&&prev.at-row.at<=300000){
     prev.count++
     prev.event=row.event+' ×'+prev.count
   }else{
     const item={...row,count:1}
     latest.set(row.event,item)
     out.push(item)
   }
 }
 return out
}
function annotatePaths(s,meta){
 if(s.state!=='Running'||s.stale)return
 for(const n of [...s.peers||[],...s.shared||[]]){
   if(!n.online||n.path!=='unknown'||!n.idle)continue
   const last=meta?.lastPaths?.[n.nodeId]
   const path=last?.ip===n.ip&&last?.path
   n.route=path==='direct'?'空闲 · 上次直连':path==='relay'?'空闲 · 上次中继':'空闲'
 }
}
if(typeof module!=='undefined')module.exports={pathEvents,groupedEvents,annotatePaths}

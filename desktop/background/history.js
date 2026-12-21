const fs=require('node:fs')
const {createHash}=require('node:crypto')
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const limit=4096,bytes=1024*1024
function history(file,p,clock=Date.now){
 let rows=[],dirty=false,flushed=0
 function prune(){
   const now=clock()
   const next=rows.filter(r=>Array.isArray(r)&&r.length===5&&typeof r[0]==='string'&&/^[a-f0-9]{64}$/.test(r[0])&&
     Number.isSafeInteger(r[1])&&r[1]>now-Number(p.retention)*3600000&&r[1]<=now&&
     (r[2]===null||Number.isFinite(r[2])&&r[2]>=0)&&[0,1,2,3].includes(r[3])&&
     ['direct','relay','unknown'].includes(r[4])).slice(-limit)
   if(next.length!==rows.length)dirty=true
   rows=next
 }
 function flush(force=false){
   if(!p.history){
     rows=[]
     fs.rmSync(file,{force:true})
     fs.rmSync(file+'.tmp',{force:true})
     return
   }
   prune()
   if(!dirty||!force&&clock()-flushed<60000)return
   const text=JSON.stringify(rows)
   if(Buffer.byteLength(text)>bytes)throw Error('History limit')
   fs.rmSync(file+'.tmp',{force:true})
   fs.writeFileSync(file+'.tmp',text,{mode:0o600,flag:'wx'})
   fs.renameSync(file+'.tmp',file)
   dirty=false;flushed=clock()
 }
 try{
   if(p.history&&fs.statSync(file).size>bytes)dirty=true
   else if(p.history){
     const parsed=JSON.parse(fs.readFileSync(file,'utf8'))
     if(Array.isArray(parsed))rows=parsed
     else dirty=true
   }
 }catch(error){if(error.code!=='ENOENT')dirty=true}
 function key(scope,n){return hash([scope,n.nodeId,n.ip])}
 function add(scope,n,r){
   if(!p.history||r.error||r.sent!==3)return
   rows.push([key(scope,n),r.time,r.ms,r.received,['direct','relay'].includes(n.path)?n.path:'unknown'])
   if(rows.length>limit)rows.shift()
   dirty=true
 }
 function read(scope,n){
   if(!p.history||!n)return []
   const id=key(scope,n)
   prune()
   return rows.filter(r=>r[0]===id).map(([,time,ms,received,path])=>({time,ms,received,sent:3,path}))
 }
 function summary(scope,n){
   const rows=read(scope,n)
   const received=rows.reduce((sum,r)=>sum+r.received,0)
   const total=rows.reduce((sum,r)=>sum+r.ms*r.received,0)
   return {count:rows.length,received,average:received?total/received:null,time:rows.at(-1)?.time}
 }
 return {flush,add,read,summary}
}
module.exports={history}

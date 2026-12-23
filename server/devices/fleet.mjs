import {DatabaseSync} from 'node:sqlite'
import {createHash,randomBytes} from 'node:crypto'
import {ensure} from './inventory.mjs'
import {routes,validName,clients,revision,tagFor,grants,change} from './policy.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const token=()=>randomBytes(32).toString('hex')
const states=['connected','timeout','dns-error','refused','unreachable','unknown']
function parse(raw){
 try{const list=routes(raw);ensure(list.length<=16);return list}catch{ensure(false)}
}
function readPolicy(raw){
 try{
  const p=JSON.parse(raw)
  // An unmanaged catch-all could silently defeat port scoping.
  ensure(Array.isArray(p.acls)&&!p.grants&&p.acls.every(a=>a.action==='accept'&&a.dst.every(d=>
   d==='autogroup:self:*'||/^tag:[a-z0-9-]+:(?:\*|[0-9,\-]+)$/.test(d))))
  return p
 }catch{ensure(false,409,'policy')}
}
export function fleet(request,file,secret){
 const db=new DatabaseSync(file)
 db.exec('CREATE TABLE IF NOT EXISTS servers(name TEXT PRIMARY KEY,code TEXT,until INTEGER,agent TEXT,node TEXT,routes TEXT,seen INTEGER,health TEXT)')
 const one=name=>db.prepare('SELECT * FROM servers WHERE name=?').get(name)
 const records=()=>db.prepare('SELECT * FROM servers ORDER BY name').all()
 async function snapshot(){
  const [{policy},data]=await Promise.all([request('policy'),request('node')])
  const nodes=data.nodes||[],devices=clients(nodes),p=readPolicy(policy)
  return {p,policy,nodes,devices,rev:revision(p,devices)}
 }
 async function write(s,p){
  const body={policy:JSON.stringify(p)}
  await request('policy/check','POST',body)
  const fresh=await snapshot()
  ensure(fresh.rev===s.rev&&fresh.policy===s.policy,409,'stale')
  await request('policy','PUT',body)
  ensure(JSON.stringify(readPolicy((await request('policy')).policy))===body.policy,409,'policy')
 }
 function binding(s,row){
  const matched=s.nodes.filter(n=>n.tags?.includes(tagFor(row.name)))
  return matched.length===1&&matched[0].tags.length===1&&String(matched[0].id)===row.node?matched[0]:null
 }
 function access(s,name){
  try{return grants(s.p,name,s.devices).byPort}catch{ensure(false,409,'policy')}
 }
 async function run(subject,c,step){
  const {op,name}=c
  if(subject!==null){
   let owner
   try{owner=secret('fleet-admin')}catch{ensure(false,403,'fleetAdmin')}
   ensure(hash(subject)===owner,403,'fleetAdmin')
   ensure(['list','issue','cancel','grant'].includes(op))
   if(op!=='list')step()
  }else ensure(['claim','report'].includes(op),403,'forbidden')
  if(op==='list'){
   const s=await snapshot()
   return {ok:true,devices:s.devices,revision:s.rev,servers:records().map(row=>{
    const n=binding(s,row),fresh=!!n?.online&&row.seen>Date.now()-95000
    let acl={}
    try{if(row.agent)acl=access(s,row.name)}catch{acl=null}
    const health=fresh?JSON.parse(row.health):[]
    return {name:row.name,nodeId:n?String(n.id):null,until:row.until,pending:!row.agent,seen:row.seen,online:!!n?.online,
     ips:n?.ipAddresses||n?.ip_addresses||[],fresh,locked:!acl||!n,
     services:parse(row.routes).map((item,i)=>({...item,tcp:health[i]||'unknown',ids:acl?.[item.port]||[]}))}
   })}
  }
  ensure(validName(name))
  const row=one(name),tag=tagFor(name)
  if(op==='report'){
   ensure(typeof c.token==='string'&&row?.agent===hash(c.token),403,'forbidden')
   ensure(/^\d{1,20}$/.test(c.id)&&(!row.node||row.node===String(c.id)))
   ensure(Array.isArray(c.health)&&c.health.length===parse(row.routes).length&&c.health.every(h=>states.includes(h)))
   if(!row.node)ensure(binding(await snapshot(),{...row,node:String(c.id)}),409,'stale')
   db.prepare('UPDATE servers SET node=?,seen=?,health=? WHERE name=?').run(String(c.id),Date.now(),JSON.stringify(c.health),name)
   return {ok:true}
  }
  if(op==='cancel'){
   ensure(row&&!row.agent,409,'stale')
   db.prepare('DELETE FROM servers WHERE name=?').run(name)
   return {ok:true}
  }
  if(op==='issue'||op==='claim'){
   if(op==='issue'){parse(c.routes);ensure(!row||(!row.agent&&row.until<Date.now()),409,'duplicate')}
   else ensure(typeof c.code==='string'&&row?.code===hash(c.code)&&row.until>Date.now()&&row.routes===c.routes,403,'ended')
   const s=await snapshot()
   ensure(!s.nodes.some(n=>n.name===name||n.givenName===name||n.tags?.includes(tag)),409,'duplicate')
   ensure(!JSON.stringify(s.p).includes('"'+tag+'"')&&!JSON.stringify(s.p).includes('"'+tag+':'),409,'policy')
   if(op==='issue'){
    const code='isl1-'+token(),until=Date.now()+600000
    db.prepare('INSERT OR REPLACE INTO servers(name,code,until,routes) VALUES(?,?,?,?)').run(name,hash(code),until,c.routes)
    return {ok:true,code,until}
   }
   const next={...s.p,tagOwners:{...s.p.tagOwners,[tag]:[]}}
   await write(s,next)
   const agent=token()
   const {preAuthKey}=await request('preauthkey','POST',{aclTags:[tag],reusable:false,ephemeral:false,expiration:new Date(Date.now()+300000).toISOString()})
   ensure(preAuthKey?.key&&!preAuthKey.reusable,502,'controller')
   db.prepare('UPDATE servers SET code=NULL,agent=?,until=NULL WHERE name=?').run(hash(agent),name)
   return {ok:true,key:preAuthKey.key,token:agent}
  }
  const s=await snapshot()
  ensure(row?.node&&s.rev===c.revision,409,'stale')
  const n=binding(s,row)
  ensure(n&&parse(row.routes).some(r=>r.port===c.port)&&Array.isArray(c.ids),409,'stale')
  const old=access(s,name)[c.port]||[]
  ensure(c.ids.every(id=>s.devices.some(d=>d.id===id)&&(old.includes(id)||n.online&&row.seen>Date.now()-95000)),409,'stale')
  await write(s,change(s.p,name,s.devices,c.port,c.ids))
  console.info(JSON.stringify({action:'grant',name,port:c.port,ids:c.ids,at:Date.now()}))
  return {ok:true}
 }
 let queue=Promise.resolve()
 return (...args)=>{
  const pending=queue.then(()=>run(...args))
  queue=pending.catch(()=>{})
  return pending
 }
}

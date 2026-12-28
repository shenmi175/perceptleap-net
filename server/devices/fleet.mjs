import {retirements} from './retire.mjs'
import {catalog} from './catalog.mjs'
import {journal} from './audit.mjs'
import {policies} from './peers.mjs'
import {deviceGroups} from './groups.mjs'
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomBytes} from 'node:crypto'
import {ensure,identity} from './inventory.mjs'
import {routes,validName,clients,revision,tagFor,grants,change,principal,serverLink} from './policy.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const token=()=>randomBytes(32).toString('hex')
const states=['connected','timeout','dns-error','refused','unreachable','unknown']
function parse(raw){
 try{const list=routes(raw);ensure(list.length<=16);return list}catch{ensure(false)}
}
function readPolicy(raw){
 try{return JSON.parse(raw)}catch{ensure(false,409,'policy')}
}
export function fleet(request,file,secret){
 const db=new DatabaseSync(file)
 db.exec('CREATE TABLE IF NOT EXISTS servers(name TEXT PRIMARY KEY,code TEXT,until INTEGER,agent TEXT,node TEXT,routes TEXT,seen INTEGER,health TEXT)')
 if(!db.prepare('PRAGMA table_info(servers)').all().some(c=>c.name==='native'))
  db.exec('ALTER TABLE servers ADD COLUMN native INTEGER NOT NULL DEFAULT 0')
 if(!db.prepare('PRAGMA table_info(servers)').all().some(c=>c.name==='note'))
  db.exec("ALTER TABLE servers ADD COLUMN note TEXT NOT NULL DEFAULT ''")
 db.exec("CREATE TABLE IF NOT EXISTS agent_versions(name TEXT PRIMARY KEY,version TEXT,auto INTEGER)")
 const groups=deviceGroups(db),peers=policies(db,groups,id=>directory.drop(id)),audit=journal(db,checkAdmin)
 const display=n=>n?.givenName||n?.given_name||n?.name
 const one=name=>db.prepare('SELECT * FROM servers WHERE name=?').get(name)
 const records=()=>db.prepare('SELECT * FROM servers ORDER BY name').all()
 function adminSubject(nodes){
   let admin
   try{admin=secret('fleet-admin')}catch{return null}
   return nodes.map(n=>n.user?.providerId??n.user?.provider_id).find(sub=>sub&&hash(sub)===admin)||null
 }
 const directory=catalog(db,{records,binding,adminSubject})
 const retire=retirements(db,{request,access,write,snapshot,groups,directory,display})
 async function snapshot(){
  const [{policy},data]=await Promise.all([request('policy'),request('node')])
  const nodes=data.nodes||[],devices=clients(nodes),p=readPolicy(policy)
  const servers=records().map(r=>{
   const n=binding({nodes},r)
   return [r.name,r.node,r.note,r.native,r.routes,r.until,display(n),n&&identity(n),retire.get(r.name)??null]
  })
  const s={p,policy,nodes,devices}
  s.peers=peers.snapshot(s)
  const identities=nodes.filter(n=>!n.tags?.length&&n.user?.id).map(identity)
  s.rev=revision(p,[devices,servers,groups.list(),s.peers,identities,directory.rows()])
  return s
 }
 async function write(s,p,delta){
  const body={policy:JSON.stringify(p)}
  const changed=JSON.stringify(s.p)!==body.policy
  if(changed)await request('policy/check','POST',body)
  const fresh=await snapshot()
  ensure(fresh.rev===s.rev&&fresh.policy===s.policy,409,'stale')
  if(!changed){
   if(delta)peers.commit(delta)
   return
  }
  peers.prepare(s.p,p,delta)
  await request('policy','PUT',body)
  const actual=readPolicy((await request('policy')).policy)
  ensure(JSON.stringify(actual)===body.policy,409,'policy')
  peers.resolve(actual)
 }
 function binding(s,row){
  if(retire.get(row.name))return null
  const matched=s.nodes.filter(n=>n.tags?.includes(tagFor(row.name)))
  return matched.length===1&&matched[0].tags.length===1&&String(matched[0].id)===row.node?matched[0]:null
 }
 function access(s,name,owner,proto='tcp'){
  try{return grants(s.p,name,s.devices,owner,proto)}catch{ensure(false,409,'policy')}
 }
 function serverLinks(s){
   return s.p.acls.flatMap(rule=>{
     const v=serverLink(rule)
     if(!v)return []
     const from=one(v.source),to=one(v.target)
     if(!from||!to||!binding(s,from)||!binding(s,to))return []
     return [{from:from.node,to:to.node,port:v.port,proto:v.proto}]
   })
 }
 async function link(s,c){
   ensure(c.revision===s.rev,409,'stale')
   ensure(c.from!==c.to&&['tcp','udp'].includes(c.proto)&&Number.isInteger(c.port)&&c.port>=1&&c.port<=65535&&typeof c.remove==='boolean')
   const lookup=id=>{
     ensure(typeof id==='string'&&/^[1-9][0-9]{0,19}$/.test(id))
     const rows=records().filter(r=>r.agent&&r.node===id)
     const row=rows[0],n=row&&binding(s,row)
     ensure(rows.length===1&&n,409,'stale')
     const tag=tagFor(row.name)
     ensure(Array.isArray(s.p.tagOwners?.[tag])&&s.p.tagOwners[tag].length===0,409,'policy')
     return {row,tag,fresh:n.online&&row.seen>Date.now()-95000}
   }
   const a=lookup(c.from),b=lookup(c.to)
   const existing=s.p.acls.filter(rule=>{
     const v=serverLink(rule)
     return v&&v.source===a.row.name&&v.target===b.row.name&&v.port===c.port&&v.proto===c.proto
   })
   ensure(existing.length===(c.remove?1:0),409,'stale')
   const acls=s.p.acls.filter(rule=>!existing.includes(rule))
   if(!c.remove){
     ensure(a.fresh&&b.fresh,409,'stale')
     ensure(a.row.native&&(b.row.native||c.proto==='tcp'&&parse(b.row.routes).some(v=>v.port===c.port)),409,'unmapped')
     ensure(serverLinks(s).length<256,409,'capacity')
     acls.push({action:'accept',proto:c.proto,src:[a.tag],dst:[b.tag+':'+c.port]})
   }
   await write(s,{...s.p,acls})
   return {ok:true}
 }
 function checkAdmin(subject){
   let owner
   try{owner=secret('fleet-admin')}catch{ensure(false,403,'fleetAdmin')}
   ensure(hash(subject)===owner,403,'fleetAdmin')
 }
 async function run(subject,c,step,paired){
  const {op,name}=c
  if(subject!==null){
   checkAdmin(subject)
   ensure(['list','issue','cancel','group','ungroup','peer','previewMode','mode','serverLink','publish','unpublish','grant','rule','rename','note','remove'].includes(op))
   if(op==='issue')ensure(paired,403,'primary')
   else if(!['list','previewMode'].includes(op))step()
  }else ensure(['claim','report','update'].includes(op),403,'forbidden')
  if(op==='list'){
   const s=await snapshot()
   const owner=principal(subject,s.nodes)
   const grouped=groups.list()
   // Per-snapshot ordinals let the matrix warn about crossing an account
   // boundary without returning login names, emails or OIDC subjects.
   const accounts=new Map(),byId=new Map(s.nodes.map(n=>[String(n.id),String(n.user?.id)]))
   const devices=s.devices.map(d=>{
    const uid=byId.get(d.id)
    if(!accounts.has(uid))accounts.set(uid,accounts.size+1)
    return {...d,accountIndex:accounts.get(uid)}
   })
   return {ok:true,serverLinks:serverLinks(s),services:directory.list(s),peers:s.peers,groups:grouped,mine:s.nodes.filter(n=>!n.tags?.length&&n.user?.provider==='oidc'&&(n.user.providerId??n.user.provider_id)===subject).map(n=>String(n.id)),canInherit:!!owner,devices,revision:s.rev,servers:records().map(row=>{
    const pending=retire.get(row.name)
    if(pending)return {name:row.name,display:pending.label,removing:true,locked:true,seen:row.seen,native:!!row.native,
      note:row.note,retireId:pending.node,nodeId:null,ips:[],services:[],outbound:[],fresh:false,online:false}
    const n=binding(s,row),fresh=!!n?.online&&row.seen>Date.now()-95000
    let acl={},outbound={},accounts=new Set(),udp={byPort:{},outbound:{},accounts:new Set()}
    function group(port,ids,reverse,proto){
     const g=grouped.find(g=>g.rules.some(r=>r.server===row.name&&r.port===port&&!!r.reverse===reverse&&r.proto===proto))
     return g&&ids.length===g.ids.length&&ids.every(id=>g.ids.includes(id))?{group:g.id}:{}
    }
    const reverseItems=(table,proto)=>Object.entries(table).map(([port,ids])=>({port:+port,ids,proto,...group(+port,ids,true,proto)}))
    try{if(row.agent){
     ;({byPort:acl,outbound,accounts}=access(s,row.name,owner))
     udp=access(s,row.name,owner,'udp')
    }}catch{acl=null}
    const health=fresh?JSON.parse(row.health):[]
    const services=row.native?Object.keys(acl||{}).map(port=>({port:+port,target:'host'})):parse(row.routes)
    return {agentVersion:db.prepare('SELECT version,auto FROM agent_versions WHERE name=?').get(row.name),name:row.name,display:display(n)||row.name,note:row.note,created:n?.createdAt||n?.created_at,
     outbound:[...reverseItems(outbound,'tcp'),...reverseItems(udp.outbound,'udp')],nodeId:n?String(n.id):null,until:row.until,pending:!row.agent,seen:row.seen,online:!!n?.online,
     ips:n?.ipAddresses||n?.ip_addresses||[],fresh,locked:!acl||!n,
     native:!!row.native,services:services.map((item,i)=>({...item,...group(item.port,acl?.[item.port]||[],false,'tcp'),...(accounts.has(String(item.port))?{account:true}:{}),tcp:health[i]||'unknown',ids:acl?.[item.port]||[]})).concat(Object.entries(udp.byPort).map(([port,ids])=>({
      port:+port,ids,proto:'udp',account:udp.accounts.has(port),target:'host',...group(+port,ids,false,'udp')
     })))}
   })}
  }
  if(op==='serverLink')return link(await snapshot(),c)
  if(op==='publish'||op==='unpublish')return directory.edit(await snapshot(),c)
  if(op==='group'||op==='ungroup')return groups.edit(await snapshot(),subject,c,{one,binding,access,write,peers})
  if(['peer','mode','previewMode'].includes(op)){
   const s=await snapshot()
   ensure(s.rev===c.revision,409,'stale')
   if(op==='peer'){
    const next=peers.edit(s,c,groups.list())
    await write(s,next.p,{peers:next.peers})
   }else{
    const {p,preview}=peers.switchMode(s,c.mode)
    if(op==='previewMode'){
     await request('policy/check','POST',{policy:JSON.stringify(p)})
     return {ok:true,preview}
    }
    ensure(c.confirmation===preview.confirmation,409,'stale')
    await write(s,p)
   }
   return {ok:true}
  }
  ensure(validName(name))
  const row=one(name),tag=tagFor(name)
  if(op!=='remove')ensure(!retire.get(name),409,'retiring')
  if(op==='update'){
   ensure(row?.native&&row.node&&typeof c.token==='string'&&row.agent===hash(c.token),403,'forbidden')
   return {ok:true}
  }
  if(op==='report'){
   ensure(typeof c.token==='string'&&row?.agent===hash(c.token),403,'forbidden')
   ensure(/^\d{1,20}$/.test(c.id)&&(!row.node||row.node===String(c.id)))
   ensure(Array.isArray(c.health)&&c.health.length===parse(row.routes).length&&c.health.every(h=>states.includes(h)))
   const native=c.kind==='native'
   if(native)ensure(row.routes==='')
   if(!row.node)ensure(binding(await snapshot(),{...row,node:String(c.id)}),409,'stale')
   if(native&&typeof c.version==='string'&&/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(c.version))
    db.prepare('INSERT OR REPLACE INTO agent_versions VALUES (?,?,?)').run(name,c.version,+(c.auto===true))
   else db.prepare('DELETE FROM agent_versions WHERE name=?').run(name)
   db.prepare('UPDATE servers SET node=?,seen=?,health=?,native=? WHERE name=?').run(String(c.id),Date.now(),JSON.stringify(c.health),+native,name)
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
    ensure(paired.until>Date.now(),410,'ended')
    const until=Date.now()+300000
    db.prepare('INSERT OR REPLACE INTO servers(name,code,until,routes) VALUES(?,?,?,?)').run(name,paired.ticket,until,c.routes)
    return {ok:true,until}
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
  const owner=principal(subject,s.nodes)
  if(op==='remove')return retire.remove(s,c,row,n,owner)
  ensure(n,409,'stale')
  if(['rename','note'].includes(op)){
   ensure(c.nodeId===row.node,409,'stale')
   const route='node/'+row.node
   if(op==='rename'){
    ensure(validName(c.value))
    ensure(!s.nodes.some(x=>x!==n&&display(x)===c.value)&&(!one(c.value)||c.value===name),409,'duplicate')
    await request(route+'/rename/'+c.value,'POST')
   }else if(op==='note'){
    ensure(typeof c.value==='string'&&[...c.value].length<=120&&!/[\p{Cc}\p{Cf}]/u.test(c.value))
    db.prepare('UPDATE servers SET note=? WHERE name=?').run(c.value.trim(),name)
   }
   console.info(JSON.stringify({action:op,node:row.node,at:Date.now()}))
   return {ok:true}
  }
  const reverse=c.reverse===true,account=c.account===true,proto=c.proto??'tcp'
  ensure(proto==='tcp'||proto==='udp'&&row.native)
  if(c.group){
   const group=groups.list().find(g=>g.id===c.group)
   ensure(group&&!account&&Array.isArray(c.ids)&&!c.ids.length,409,'stale')
   c={...c,ids:group.ids}
  }
  ensure(Number.isInteger(c.port)&&c.port>=1&&c.port<=65535&&Array.isArray(c.ids)&&
   (!account||owner&&!reverse&&!c.ids.length)&&(!reverse||row.native)&&
   (row.native||parse(row.routes).some(r=>r.port===c.port)),409,'stale')
  const acl=access(s,name,owner,proto)
  if(!c.proto){
   const udp=access(s,name,owner,'udp')
   ensure(!(reverse?udp.outbound:udp.byPort)[c.port]&&!groups.list().some(g=>g.rules.some(r=>r.server===name&&r.port===c.port&&!!r.reverse===reverse)),409,'unsupported')
  }
  const old=(reverse?acl.outbound:acl.byPort)[c.port]||[]
  const fresh=n.online&&row.seen>Date.now()-95000
  ensure(!account||fresh,409,'stale')
  ensure(c.ids.every(id=>s.devices.some(d=>d.id===id)&&(old.includes(id)||fresh)),409,'stale')
  await write(s,change(s.p,name,s.devices,c.port,c.ids,{owner,account,reverse,proto}),
   {assignment:[name,proto,reverse,c.port,c.group]})
  console.info(JSON.stringify({action:'grant',name,proto,account,reverse,port:c.port,ids:c.ids,at:Date.now()}))
  return {ok:true}
 }
 let queue=Promise.resolve()
 function serialize(task){
  const pending=queue.then(task)
  queue=pending.catch(()=>{})
  return pending
 }
 const enqueue=(subject,c,...args)=>serialize(()=>{
  const task=()=>run(subject,c,...args)
  if(!subject||['list','previewMode'].includes(c.op))return task()
  const kind=['group','ungroup','grant','rule','peer','mode','serverLink'].includes(c.op)?'access':
    ['publish','unpublish'].includes(c.op)?'service':'server'
  return audit.track(subject,kind,c.op,{...c,nodeId:validName(c.name)?one(c.name)?.node:c.nodeId},task)
 })
 const handle=(subject,c,step)=>enqueue(subject,c,step)
 handle.audit=audit
 handle.directory=(sub,id,machine)=>serialize(async()=>directory.lookup(await snapshot(),sub,id,machine))
 // Only the configured administrator can have issued server invitations.
 // Serialize revocation with any one-shot Agent claims in progress.
 handle.cancelPending=subject=>serialize(()=>{
   try{checkAdmin(subject)}catch{return}
   db.prepare('DELETE FROM servers WHERE agent IS NULL').run()
 })
 // Share the policy write queue with personal-device removal, including the DELETE.
 handle.release=(subject,id,remove)=>serialize(async()=>{
  const s=await snapshot()
  // Server account grants belong to the site administrator, even when
  // another account removes one of its own explicitly authorized devices.
  const owner=principal(adminSubject(s.nodes)||subject,s.nodes)
  const d=s.devices.find(x=>x.id===id)
  const node=s.nodes.find(x=>String(x.id)===id)
  ensure(d&&node?.user?.provider==='oidc'&&(node.user.providerId??node.user.provider_id)===subject,409,'stale')
  const referenced=p=>d.ips.some(ip=>JSON.stringify(p).includes('"'+ip+'"')||JSON.stringify(p).includes('"'+ip+':'))
  const next=peers.forget(s,id,s.p)
  let p=next.p
  if(referenced(p)){
   for(const row of records()){
    if(!binding(s,row))continue
    for(const proto of ['tcp','udp']){
    const acl=access({...s,p},row.name,owner,proto)
    for(const reverse of [false,true]){
     for(const [port,ids] of Object.entries(reverse?acl.outbound:acl.byPort)){
      if(ids.includes(id))p=change(p,row.name,s.devices,+port,ids.filter(x=>x!==id),{owner,reverse,proto})
     }
     }
    }
   }
   ensure(!referenced(p),409,'referenced')
  }
  await write(s,p,{peers:next.peers,forget:id})
  return remove()
 })
 handle.authorizePair=(sub,item)=>enqueue(sub,{op:'issue',name:item.name,routes:item.routes},null,item)
 // Only the record bound to the approved invitation is visible without a web session.
 handle.pairStatus=async(sub,item)=>{
   checkAdmin(sub)
   const row=one(item.name)
   ensure(row&&row.routes===item.routes,410,'ended')
   if(!row.agent){
     ensure(row.code===item.ticket,410,'ended')
     return {state:'starting'}
   }
   if(!row.node||!row.seen||row.seen<=Date.now()-95000)return {state:'starting'}
   const node=binding(await request('node'),row)
   return node?.online?{state:'online',nodeId:row.node}:{state:'starting'}
 }
 return handle
}

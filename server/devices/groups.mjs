import {randomUUID} from 'node:crypto'
import {ensure} from './inventory.mjs'
import {change,principal} from './policy.mjs'

const same=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id))
export function deviceGroups(db){
 db.exec(`CREATE TABLE IF NOT EXISTS device_groups(id TEXT PRIMARY KEY,label TEXT UNIQUE,members TEXT);
 CREATE TABLE IF NOT EXISTS group_rules(server TEXT,proto TEXT,reverse INTEGER,port INTEGER,gid TEXT,
 PRIMARY KEY(server,proto,reverse,port))`)
 const list=()=>db.prepare('SELECT * FROM device_groups ORDER BY label').all().map(g=>({
  id:g.id,label:g.label,ids:JSON.parse(g.members),
  rules:db.prepare('SELECT server,proto,reverse,port FROM group_rules WHERE gid=? ORDER BY server,proto,reverse,port').all(g.id)
 }))
 function assignment(name,proto,reverse,port,gid){
  if(gid)db.prepare('INSERT OR REPLACE INTO group_rules VALUES(?,?,?,?,?)').run(name,proto,+reverse,port,gid)
  else db.prepare('DELETE FROM group_rules WHERE server=? AND proto=? AND reverse=? AND port=?').run(name,proto,+reverse,port)
 }
 function remove(id){
  db.prepare('DELETE FROM group_rules WHERE gid=?').run(id)
  db.prepare('DELETE FROM device_groups WHERE id=?').run(id)
 }
 // Called only by the policy transaction after controller readback.
 function forget(id){
   for(const group of list()){
    if(!group.ids.includes(id))continue
    const ids=group.ids.filter(i=>i!==id)
    if(!ids.length)remove(group.id)
    else db.prepare('UPDATE device_groups SET members=? WHERE id=?').run(JSON.stringify(ids),group.id)
   }
 }
 async function edit(s,subject,c,{one,binding,access,write,peers}){
  ensure(s.rev===c.revision,409,'stale')
  const current=list(),previous=current.find(g=>g.id===c.group)
  ensure(!c.group||previous,409,'stale')
  const deleting=c.op==='ungroup'
  if(deleting)ensure(previous)
  const ids=deleting?[]:c.ids,label=typeof c.label==='string'?c.label.trim():''
  ensure(Array.isArray(ids)&&ids.length<=100&&new Set(ids).size===ids.length&&ids.every(id=>s.devices.some(d=>d.id===id)))
  if(!deleting){
   ensure(ids.length&&label&&label.length<=32&&!/[\p{Cc}\p{Cf}]/u.test(label))
   ensure(!current.some(g=>g.id!==c.group&&g.label===label),409,'duplicate')
  }
  const owner=principal(subject,s.nodes)
  let p=s.p
  for(const r of previous?.rules||[]){
   const row=one(r.server),reverse=!!r.reverse
   const n=row&&binding(s,row)
   ensure(n,409,'stale')
   const acl=access({...s,p},r.server,owner,r.proto)
   const existing=(reverse?acl.outbound:acl.byPort)[r.port]||[]
   ensure(same(previous.ids,existing),409,'policy')
   if(same(ids,existing))continue
   if(ids.some(id=>!existing.includes(id)))ensure(n.online&&row.seen>Date.now()-95000,409,'stale')
   p=change(p,r.server,s.devices,r.port,ids,{owner,reverse,proto:r.proto})
  }
  const next=peers.regroup(s,previous,ids,p)
  await write(s,next.p,{peers:next.peers,edit:{id:previous?.id||randomUUID(),deleting,label,ids}})
  return {ok:true}
 }
 function save({id,deleting,label,ids}){
  if(deleting)remove(id)
  else db.prepare('INSERT INTO device_groups VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET label=excluded.label,members=excluded.members')
    .run(id,label,JSON.stringify(ids))
 }
 return {list,assignment,forget,edit,save,drop:name=>db.prepare('DELETE FROM group_rules WHERE server=?').run(name)}
}

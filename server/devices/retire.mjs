// Node deletion and tag release are separate controller calls. Keep the
// binding until both are confirmed. A retry never targets a replacement.
import {ensure,identity} from './inventory.mjs'
import {tagFor,serverLink} from './policy.mjs'

const ips=n=>n.ipAddresses??n.ip_addresses??[]
function withoutTag(policy,tag,addresses){
 const p=structuredClone(policy)
 if(p.tagOwners&&Object.hasOwn(p.tagOwners,tag)){
  ensure(Array.isArray(p.tagOwners[tag])&&!p.tagOwners[tag].length,409,'policy')
  delete p.tagOwners[tag]
 }
 const raw=JSON.stringify(p)
 for(const ref of [tag,...addresses]){
  ensure(!raw.includes('"'+ref+'"')&&!raw.includes('"'+ref+':'),409,'referenced')
 }
 return p
}

export function retirements(db,{request,access,write,snapshot,groups,directory,display}){
 db.exec('CREATE TABLE IF NOT EXISTS retiring(name TEXT PRIMARY KEY, node TEXT NOT NULL, label TEXT NOT NULL, fingerprint TEXT NOT NULL, addresses TEXT NOT NULL)')
 const get=name=>db.prepare('SELECT * FROM retiring WHERE name=?').get(name)
 function finish(row){
  db.exec('BEGIN IMMEDIATE')
  try{
   db.prepare('DELETE FROM servers WHERE name=? AND node=?').run(row.name,row.node)
   db.prepare('DELETE FROM agent_versions WHERE name=?').run(row.name)
   groups.drop(row.name)
   directory.drop(row.node)
   db.prepare('DELETE FROM retiring WHERE name=?').run(row.name)
   db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
 }
 async function remove(s,c,row,n,owner){
  const {name,node}=row,tag=tagFor(name)
  ensure(c.nodeId===node&&row.agent,409,'stale')
  let saved=get(name)
  if(!saved){
   ensure(n&&c.value===display(n),409,'stale')
   const {other}=access(s,name,owner)
   const p={...s.p,acls:access({...s,p:{...s.p,acls:other}},name,owner,'udp').other}
   p.acls=p.acls.filter(r=>{
    const v=serverLink(r)
    return !v||v.source!==name&&v.target!==name
   })
   withoutTag(p,tag,ips(n))
   await write(s,p)
   db.prepare('INSERT INTO retiring VALUES(?,?,?,?,?)').run(name,node,c.value,identity(n),JSON.stringify(ips(n)))
   saved=get(name)
  }
  ensure(saved.node===node&&saved.label===c.value,409,'stale')
  try{
   const current=await snapshot()
   const original=current.nodes.find(v=>String(v.id)===node)
   const addresses=JSON.parse(saved.addresses)
   withoutTag(current.p,tag,addresses)
   ensure(!current.nodes.some(v=>v!==original&&v.tags?.includes(tag)),409,'stale')
   if(original){
    ensure(original.tags?.length===1&&original.tags[0]===tag&&identity(original)===saved.fingerprint&&
     display(original)===saved.label&&JSON.stringify(ips(original))===saved.addresses,409,'stale')
    await request('node/'+node,'DELETE')
   }
   const after=await snapshot()
   ensure(!after.nodes.some(v=>String(v.id)===node||v.tags?.includes(tag)),409,'stale')
   const clean=withoutTag(after.p,tag,addresses)
   await write(after,clean)
   finish(row)
  }catch(e){
   if(['referenced','policy','stale'].includes(e?.message))throw e
   ensure(false,409,'retiring')
  }
  return {ok:true}
 }
 return {get,remove}
}

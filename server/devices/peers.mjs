// Personal device rules are directional. Keep them as a draft until the
// operator switches the whole site out of same-account interconnection.
import {isDeepStrictEqual as equal} from 'node:util'
import {ensure,identity} from './inventory.mjs'
import {revision,reverseRule} from './policy.mjs'

const self={action:'accept',src:['autogroup:member'],dst:['autogroup:self:*']}
const exact=(list,ids)=>list.length===ids.length&&list.every(id=>ids.includes(id))
const sameRow=(a,b)=>a.to===b.to&&a.proto===b.proto&&a.port===b.port
const check=condition=>ensure(condition,409,'policy')
const devices=(s,ids)=>ids.map(id=>{
  const device=s.devices.find(d=>d.id===id)
  check(device)
  return device
})
const signature=(s,id)=>{
  const node=s.nodes.find(n=>String(n.id)===id)
  check(node?.user?.id&&!node.tags?.length)
  return revision(identity(node),devices(s,[id])[0].ips.slice().sort())
}

function split(p){
  try{
    check(Array.isArray(p.acls)&&!Object.hasOwn(p,'grants'))
    const inherited=p.acls.filter(r=>equal(r,self))
    check(inherited.length<2)
    const other=[],personal=[]
    for(const rule of p.acls){
      check(rule.action==='accept'&&Array.isArray(rule.src)&&rule.src.length&&Array.isArray(rule.dst)&&rule.dst.length)
      if(equal(rule,self))continue
      if(reverseRule(rule)||rule.dst.every(d=>/^tag:[a-z0-9-]+:(?:\*|[0-9,\-]+)$/.test(d)))other.push(rule)
      else personal.push(rule)
    }
    return {mode:inherited.length?'account':'restricted',other,personal}
  }catch{check(false)}
}

function compile(s,rules){
  return rules.map(({to,ids,proto,port})=>({
    action:'accept',proto,
    src:devices(s,ids).flatMap(d=>d.ips).sort(),
    dst:devices(s,[to])[0].ips.slice().sort().map(ip=>ip+':'+port)
  }))
}

// Never import an unrecognised personal ACL or re-bind a stored rule to a
// newly enrolled machine which happens to inherit an ID or IP address.
function read(s,stored){
  const {personal,mode}=split(s.p)
  for(const [id,digest] of Object.entries(stored.bindings))check(signature(s,id)===digest)
  const rules=stored.rules
  check(equal(personal,mode==='account'?[]:compile(s,rules)))
  return {rules,mode}
}

function plan(s,rules,mode=s.peers.mode,p=s.p){
  const ids=new Set(rules.flatMap(r=>[r.to,...r.ids]))
  const bindings=Object.fromEntries([...ids].map(id=>[id,signature(s,id)]))
  const {other}=split(p)
  const acls=mode==='account'?[self,...other]:[...other,...compile(s,rules)]
  return {p:{...p,acls},peers:{rules,bindings}}
}

function edit(s,c,groups){
  const {to,port,proto,group}=c
  ensure(['tcp','udp'].includes(proto)&&Number.isInteger(port)&&port>=1&&port<=65535)
  ensure(s.devices.some(d=>d.id===to)&&Array.isArray(c.ids)&&(!group||!c.ids.length))
  const ids=group?groups.find(g=>g.id===group)?.ids:c.ids
  ensure(Array.isArray(ids)&&ids.length<=100&&new Set(ids).size===ids.length&&ids.every(id=>s.devices.some(d=>d.id===id)))
  ensure(!ids.includes(to),409,'self')
  const rules=s.peers.rules.filter(r=>!sameRow(r,c))
  if(ids.length)rules.push({to,proto,port,ids:ids.slice().sort(),...(group?{group}:{})})
  ensure(rules.length<=256,409,'capacity')
  return plan(s,rules)
}

function regroup(s,previous,ids,p){
  if(!previous||!s.peers.rules.some(r=>r.group===previous.id))return {p}
  const rules=s.peers.rules.flatMap(r=>{
    if(r.group!==previous.id)return [r]
    check(exact(r.ids,previous.ids))
    ensure(!ids.includes(r.to),409,'self')
    return ids.length?[{...r,ids:ids.slice().sort()}]:[]
  })
  return plan(s,rules,s.peers.mode,p)
}

function forget(s,id,p){
  const rules=s.peers.rules.filter(r=>r.to!==id).map(r=>({...r,ids:r.ids.filter(x=>x!==id)})).filter(r=>r.ids.length)
  return plan(s,rules,s.peers.mode,p)
}

function switchMode(s,mode){
  ensure(['account','restricted'].includes(mode)&&mode!==s.peers.mode)
  const {rules}=s.peers
  const {p}=plan(s,rules,mode)
  const accounts=new Map(s.nodes.filter(n=>n.user?.id&&!n.tags?.length).map(n=>[String(n.id),String(n.user.id)]))
  const cross=rules.filter(r=>r.ids.some(id=>accounts.get(id)!==accounts.get(r.to))).length
  return {p,preview:{mode,rules:rules.length,devices:s.devices.length,cross,confirmation:revision(p,s.rev)}}
}

// A write to Headscale and a SQLite transaction cannot share a commit.
// Keep exactly one recoverable intent. Reconcile a lost PUT response on
// the next serialized read, and refuse a third, unknown controller state.
export function policies(db,groups,dropService){
  db.exec(`CREATE TABLE IF NOT EXISTS peer_state(id INTEGER PRIMARY KEY, payload TEXT);
    CREATE TABLE IF NOT EXISTS policy_pending(id INTEGER PRIMARY KEY, before TEXT, after TEXT, payload TEXT)`)
  function commit(delta){
    db.exec('BEGIN IMMEDIATE')
    try{
      if(delta.peers)db.prepare('INSERT OR REPLACE INTO peer_state VALUES(1,?)').run(JSON.stringify(delta.peers))
      if(delta.edit)groups.save(delta.edit)
      // Explicit ACLs may already be gone, even if a later DELETE is
      // interrupted. Removing their group membership is part of that write.
      if(delta.forget){
        groups.forget(delta.forget)
        dropService(delta.forget)
      }
      if(delta.assignment)groups.assignment(...delta.assignment)
      db.exec('DELETE FROM policy_pending')
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  function resolve(p){
    const pending=db.prepare('SELECT * FROM policy_pending WHERE id=1').get()
    if(!pending)return
    const actual=revision(p,[])
    if(actual===pending.after)commit(JSON.parse(pending.payload))
    else if(actual===pending.before)db.exec('DELETE FROM policy_pending')
    else check(false)
  }
  function prepare(before,after,delta){
    if(!delta)return
    db.prepare('INSERT INTO policy_pending VALUES(1,?,?,?)').run(revision(before,[]),revision(after,[]),JSON.stringify(delta))
  }
  function snapshot(s){
    resolve(s.p)
    const row=db.prepare('SELECT payload FROM peer_state WHERE id=1').get()
    return read(s,row?JSON.parse(row.payload):{rules:[],bindings:{}})
  }
  return {snapshot,commit,prepare,resolve,edit,regroup,forget,switchMode}
}

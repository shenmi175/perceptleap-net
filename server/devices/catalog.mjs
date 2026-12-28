// A service describes an existing private listener. Editing an entry never
// changes ACLs, publishes a port, creates DNS records or calls its backend.
import {randomUUID} from 'node:crypto'
import {ensure,identity} from './inventory.mjs'
import {grants,principal} from './policy.mjs'

const protoOf=p=>p==='udp'?'udp':'tcp'
const usable=n=>n&&(!n.expiry||n.expiry.startsWith('0001-')||Date.parse(n.expiry)>Date.now())
const subject=n=>n?.user?.provider==='oidc'&&!n.tags?.length&&(n.user.providerId??n.user.provider_id)
const labelRE=/^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/

function validate(c){
  const {to,proto,port,path='',alias=''}=c,label=typeof c.label==='string'?c.label.trim():''
  ensure(label&&[...label].length<=40&&!/[\p{Cc}\p{Cf}]/u.test(label))
  ensure(['https','http','tcp','udp'].includes(proto)&&Number.isInteger(port)&&port>=1&&port<=65535)
  ensure(typeof path==='string'&&path.length<=160&&typeof alias==='string')
  ensure(!path||(['https','http'].includes(proto)&&path.startsWith('/')&&!path.includes('//')&&
    path.slice(1).split('/').every(part=>!part||/^[a-zA-Z0-9_~-][a-zA-Z0-9_~.-]*$/.test(part))))
  ensure(!alias||proto==='https'&&labelRE.test(alias))
  return {to,proto,port,path,alias,label}
}
export function catalog(db,{records,binding,adminSubject}){
  db.exec('CREATE TABLE IF NOT EXISTS services(id TEXT PRIMARY KEY, node TEXT NOT NULL, identity TEXT NOT NULL, spec TEXT NOT NULL)')
  const rows=()=>db.prepare('SELECT * FROM services ORDER BY id').all()
  function source(s,to){
    const server=records().find(row=>row.node===to&&row.agent)
    const personal=s.devices.find(d=>d.id===to)
    const node=server?binding(s,server):personal?s.nodes.find(n=>String(n.id)===to):null
    return {node,server}
  }
  function allowed(s,node,server,item){
    const proto=protoOf(item.proto)
    if(!usable(node))return []
    if(server){
      try{
        const admin=adminSubject(s.nodes)
        const rule=grants(s.p,server.name,s.devices,principal(admin,s.nodes),proto)
        if(rule.accounts.has(String(item.port)))return s.nodes.filter(n=>subject(n)===admin).map(n=>String(n.id))
        return rule.byPort[item.port]||[]
      }catch{return []}
    }
    if(s.peers.mode==='account')return s.nodes.filter(n=>!n.tags?.length&&n.user?.id&&
      String(n.user.id)===String(node.user.id)&&String(n.id)!==item.to).map(n=>String(n.id))
    return s.peers.rules.find(r=>r.to===item.to&&r.port===item.port&&r.proto===proto)?.ids||[]
  }
  function describe(s,row){
    const item={id:row.id,...JSON.parse(row.spec)}
    const {node,server}=source(s,row.node)
    const stale=!node||identity(node)!==row.identity
    return {...item,stale,ids:stale?[]:allowed(s,node,server,item)}
  }
  function list(s){return rows().map(row=>describe(s,row)).sort((a,b)=>a.label.localeCompare(b.label))}
  function lookup(s,sub,id,machine){
    const n=s.nodes.find(n=>String(n.id)===id)
    ensure(typeof sub==='string'&&subject(n)===sub&&n.online&&usable(n)&&s.devices.some(d=>d.id===id),403,'owner')
    if(machine!==undefined)ensure(machine&&(n.machineKey??n.machine_key)===machine,403,'owner')
    const items=list(s).filter(item=>item.ids.includes(id)).map(({ids,stale,...item})=>{
      const {node}=source(s,item.to)
      return {...item,addresses:node.ipAddresses??node.ip_addresses??[]}
    })
    return {ok:true,items}
  }
  function edit(s,c){
    ensure(s.rev===c.revision,409,'stale')
    const existing=rows()
    if(c.id!==undefined)ensure(existing.some(r=>r.id===c.id&&r.node===c.to),409,'stale')
    if(c.op==='unpublish'){
      ensure(c.id)
      db.prepare('DELETE FROM services WHERE id=?').run(c.id)
      return {ok:true}
    }
    ensure(c.id||existing.length<128,409,'capacity')
    const item=validate(c)
    const {node,server}=source(s,item.to)
    ensure(node&&typeof item.to==='string'&&(node.machineKey??node.machine_key),409,'stale')
    if(server&&!server.native){
      ensure(item.proto!=='udp'&&server.routes.split(',').some(r=>r.startsWith(item.port+'=')),409,'unmapped')
    }
    if(item.alias)ensure(!s.nodes.some(n=>(n.givenName||n.given_name||n.name)===item.alias),409,'duplicate')
    for(const row of existing){
      if(row.id===c.id)ensure(identity(node)===row.identity,409,'stale')
      else{
        const other=JSON.parse(row.spec)
        ensure(other.label.toLowerCase()!==item.label.toLowerCase()&&
          (!item.alias||item.alias!==other.alias||item.to===other.to),409,'duplicate')
      }
    }
    const id=c.id||randomUUID()
    db.prepare('INSERT OR REPLACE INTO services VALUES(?,?,?,?)').run(id,item.to,identity(node),JSON.stringify(item))
    return {ok:true,id}
  }
  function drop(id){db.prepare('DELETE FROM services WHERE node=?').run(id)}
  return {lookup,list,edit,drop,rows}
}

import {createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'

export class Failure extends Error {
  constructor(status,code){super(code);this.status=status}
}
export function ensure(condition,status=400,code='invalid'){
  if(!condition)throw new Failure(status,code)
}

export function headscale(base,key){
  return async (path,method='GET',body={})=>{
    const res=await fetch(base+'/api/v1/'+path,{
      method,headers:{authorization:'Bearer '+key,'content-type':'application/json'},
      body:['POST','PUT'].includes(method)?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(7000)
    })
    ensure(res.ok,502,'controller')
    return res.json()
  }
}

const hash=s=>createHash('sha256').update(s).digest('hex')
const owned=(n,subject)=>n.user?.provider==='oidc'&&
  (n.user.providerId??n.user.provider_id)===subject&&!n.tags?.length&&!!n.id
const nameOf=n=>n.givenName||n.given_name||n.name
const fingerprint=n=>hash(JSON.stringify([String(n.id),n.machineKey??n.machine_key,n.createdAt??n.created_at,n.user?.id]))
export {fingerprint as identity}
const addresses=n=>n.ipAddresses??n.ip_addresses??[]

export function inventory(request,file,release){
  const db=new DatabaseSync(file)
  db.exec('CREATE TABLE IF NOT EXISTS notes (device TEXT PRIMARY KEY, note TEXT NOT NULL)')
  const get=db.prepare('SELECT note FROM notes WHERE device=?')
  const set=db.prepare('INSERT OR REPLACE INTO notes VALUES (?,?)')
  const remove=db.prepare('DELETE FROM notes WHERE device=?')
  const serialize=n=>{
    const identity=fingerprint(n),note=get.get(identity)?.note||''
    return {id:String(n.id),name:nameOf(n),note,addresses:addresses(n),online:!!n.online,
      created:n.createdAt??n.created_at,seen:n.lastSeen??n.last_seen,expiry:n.expiry,
      revision:hash(JSON.stringify([identity,nameOf(n),note,addresses(n)]))}
  }
  async function run(subject,command,revoke){
    ensure(typeof subject==='string'&&subject.length>0,403,'forbidden')
    const {action,id,value,revision}=command
    ensure(['list','rename','note','expire','delete','lost'].includes(action))
    const nodes=(await request('node')).nodes||[]
    const mine=nodes.filter(n=>owned(n,subject))
    if(action==='list')return {devices:mine.map(serialize)}
    ensure(typeof id==='string'&&/^[1-9]\d{0,19}$/.test(id))
    const n=mine.find(n=>String(n.id)===id)
    ensure(n,404,'unavailable')
    ensure(serialize(n).revision===revision,409,'stale')
    const lost=action==='lost'
    if(lost){
      ensure(typeof revoke==='function'&&release,403,'reauth')
      ensure(command.localId!==id&&mine.some(x=>String(x.id)===command.localId),403,'owner')
    }
    if(action==='rename'){
      ensure(typeof value==='string'&&/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value))
      ensure(!nodes.some(other=>other!==n&&nameOf(other)?.toLowerCase()===value),409,'duplicate')
    }else if(action==='note'){
      ensure(typeof value==='string'&&[...value].length<=120&&!/[\p{Cc}\p{Cf}]/u.test(value))
    }else{
      ensure(value===nameOf(n),409,'stale')
      if(action==='delete'){
        ensure(!n.online||command.allowOnline===true,409,'online')
        if(!release){
          const {policy}=await request('policy')
          ensure(typeof policy==='string',503,'policy')
          // Never release an address explicitly referenced in an ACL without admin review.
          ensure(!addresses(n).some(ip=>policy.includes(ip)),409,'referenced')
        }
      }
    }
    const route='node/'+id
    const fresh=(await request(route)).node
    ensure(fresh&&owned(fresh,subject)&&serialize(fresh).revision===revision,409,'stale')
    if(action==='note'){
      if(value.trim())set.run(fingerprint(n),value.trim())
      else remove.run(fingerprint(n))
    }else if(action==='delete'||lost){
      ensure(lost||!fresh.online||command.allowOnline===true,409,'online')
      if(lost){
        // Cut off the service keys and in-flight logins first. Expire the
        // node even if an unmanaged ACL prevents safe address recycling.
        await revoke()
        try{await request(route+'/expire','POST')}catch{ensure(false,502,'unconfirmed')}
      }
      try{
        if(release)await release(subject,id,async()=>{
          const current=(await request(route)).node
          ensure(current&&owned(current,subject)&&serialize(current).revision===revision&&(lost||!current.online||command.allowOnline===true),409,'stale')
          await request(route,'DELETE')
        })
        else await request(route,'DELETE')
      }catch(e){
        if(lost)ensure(false,409,'isolated')
        throw e
      }
      if(!lost)await revoke?.()
      remove.run(fingerprint(n))
    }else if(action==='expire'){
      await request(route+'/expire','POST')
      await revoke?.()
    }else{
      await request(route+'/rename/'+value,'POST')
    }
    console.info(JSON.stringify({action,actor:hash(subject).slice(0,16),node:id,time:Date.now()}))
    return {ok:true}
  }
  // Serialize mutations so two clients cannot both pass the same revision check.
  let queue=Promise.resolve()
  return (subject,command,revoke)=>{
    const pending=queue.then(()=>run(subject,command,revoke))
    queue=pending.catch(()=>{})
    return pending
  }
}

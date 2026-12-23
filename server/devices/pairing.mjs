import {createHash,createPublicKey,randomBytes,randomInt,verify} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {ensure} from './inventory.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const token=()=>randomBytes(24).toString('hex')
const code=()=>Array.from({length:8},()=> '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[randomInt(32)]).join('')
const digits=()=>String(randomInt(1000000)).padStart(6,'0')
const personal=(node,subject)=>node?.user?.provider==='oidc'&&node.user.providerId===subject&&!node.tags?.length
const active=n=>n.online&&(!n.expiry||n.expiry.startsWith('0001-')||Date.parse(n.expiry)>Date.now())

// The public endpoint can reserve one invitation and supply one pending Headscale
// request. It cannot choose a user, issue a credential or register a node.
export function pairing(request,file,origin,now=Date.now){
  const db=new DatabaseSync(file)
  db.exec(`CREATE TABLE IF NOT EXISTS masters(subject TEXT PRIMARY KEY, id TEXT, machine TEXT, pub TEXT UNIQUE, number TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS audit(at INTEGER, actor TEXT, event TEXT, node TEXT);
    CREATE TABLE IF NOT EXISTS used(nonce TEXT PRIMARY KEY, expiry INTEGER)`)
  const master=sub=>db.prepare('SELECT * FROM masters WHERE subject=?').get(sub)
  // Only hashes of the temporary code and guest ticket reach disk. A
  // registering row is a write barrier, never a request to repeat registration.
  db.exec(`PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS invitations(number TEXT PRIMARY KEY, payload TEXT, expiry INTEGER);
    CREATE TABLE IF NOT EXISTS receipts(ticket TEXT PRIMARY KEY, number TEXT, guest TEXT, expiry INTEGER)`)
  const invites=new Map(),attempts=new Map()
  function save(number,item){
    db.prepare('INSERT OR REPLACE INTO invitations VALUES (?,?,?)').run(number,JSON.stringify(item),item.until)
    invites.set(number,item)
  }
  function drop(number){
    db.prepare('DELETE FROM invitations WHERE number=?').run(number)
    invites.delete(number)
  }
  for(const row of db.prepare('SELECT * FROM invitations').all()){
    const item=JSON.parse(row.payload)
    if(item.until<=now()||master(item.subject)?.number!==row.number){drop(row.number);continue}
    if(item.result==='registering')item.result='uncertain'
    invites.set(row.number,item)
  }
  function prune(){
    clean()
    db.prepare('DELETE FROM receipts WHERE expiry<=?').run(now())
    db.prepare('DELETE FROM used WHERE expiry<=?').run(now())
    db.prepare('DELETE FROM audit WHERE at<?').run(now()-90*86400000)
  }
  prune()
  if(file!==':memory:')setInterval(prune,60000).unref()
  function audit(sub,event,node=''){
    const actor=hash(sub).slice(0,16)
    db.prepare('INSERT INTO audit VALUES (?,?,?,?)').run(now(),actor,event,node)
    console.info(JSON.stringify({at:now(),actor,event,node}))
  }
  function signed(envelope,expected,consume=true){
    const {payload,signature,pub}=envelope||{}
    ensure(typeof payload==='string'&&typeof pub==='string'&&pub.length===60&&typeof signature==='string'&&(!expected||pub===expected),403,'proof')
    let cmd
    try{
      const key=createPublicKey({key:Buffer.from(pub,'base64'),format:'der',type:'spki'})
      if(key.asymmetricKeyType==='ed25519'&&key.export({type:'spki',format:'der'}).toString('base64')===pub&&
        verify(null,Buffer.from(payload),key,Buffer.from(signature,'base64')))cmd=JSON.parse(payload)
    }catch{}
    ensure(cmd&&cmd.origin===origin&&Number.isSafeInteger(cmd.time)&&Math.abs(now()-cmd.time)<90000&&
      typeof cmd.nonce==='string'&&/^[0-9a-f]{48}$/.test(cmd.nonce),403,'proof')
    if(consume){
      db.prepare('DELETE FROM used WHERE expiry<?').run(now())
      ensure(db.prepare('INSERT OR IGNORE INTO used VALUES (?,?)').run(cmd.nonce,now()+180000).changes,409,'replay')
    }
    return cmd
  }
  function clean(){
    for(const [k,v] of invites)if(now()>=v.until){if(v.result==='registering')continue;drop(k);if(!v.result)audit(v.subject,'timeout',v.owner)}
    for(const [k,v] of attempts)if(now()>=v.until)attempts.delete(k)
  }
  function guest(body,ip){
    clean()
    ensure(['reserve','attach','poll','withdraw'].includes(body?.action))
    const item=invites.get(body.number)
    if(body.action==='reserve'){
      const bucket=attempts.get(ip)||{count:0,until:now()+60000}
      ensure(++bucket.count<=20&&attempts.size<4096,429,'limit')
      attempts.set(ip,bucket)
      ensure(item&&!item.guest,403,'code')
      if(typeof body.code!=='string'||hash(body.code)!==item.digest){
        if(++item.failures>=5){drop(body.number);audit(item.subject,'locked',item.owner)}else save(body.number,item)
        ensure(false,403,'code')
      }
      const claim=signed(body.proof,null,false)
      ensure(claim.op==='reserve'&&claim.number===body.number)
      item.guest=body.proof.pub
      delete item.digest
      const ticket=token()
      item.ticket=hash(ticket)
      save(body.number,item)
      return {ok:true,ticket,until:item.until}
    }
    ensure(typeof body.ticket==='string'&&typeof body.number==='string',410,'ended')
    const ticket=hash(body.ticket)
    const receipt=body.action==='poll'&&db.prepare('SELECT * FROM receipts WHERE ticket=? AND number=? AND expiry>?').get(ticket,body.number,now())
    ensure(receipt||(item?.guest&&item.ticket===ticket),410,'ended')
    const cmd=signed(body.proof,receipt?receipt.guest:item.guest,false)
    ensure(cmd.ticket===body.ticket&&cmd.op===body.action)
    if(receipt)return {ok:true,state:'approved',until:receipt.expiry}
    if(cmd.op==='withdraw'){
      ensure(!item.result,409,'ended')
      drop(body.number)
      audit(item.subject,'withdrawn',item.owner)
      return {ok:true}
    }
    if(cmd.op==='attach'){
      if(cmd.retry===true&&item.authId&&!item.result&&item.authId===cmd.authId&&item.os===cmd.os&&item.name===cmd.name)
        return {ok:true,state:'pending',match:item.match,until:item.until}
      ensure(!item.authId&&!item.result&&typeof cmd.authId==='string'&&/^hskey-authreq-[\w-]{24}$/.test(cmd.authId))
      ensure(typeof cmd.name==='string'&&/^[\p{L}\p{N}_.-]{1,64}$/u.test(cmd.name)&&['linux','win32','android'].includes(cmd.os))
      item.authId=cmd.authId
      item.name=cmd.name
      item.os=cmd.os
      item.match=digits()
      item.ref=token()
      save(body.number,item)
      audit(item.subject,'requested',item.owner)
    }
    return {ok:true,state:item.result||'pending',match:item.result?undefined:item.match,until:item.until}
  }
  async function owner(id,sub){
    ensure(typeof id==='string'&&/^[1-9]\d{0,19}$/.test(id))
    const n=(await request('node/'+id)).node
    ensure(personal(n,sub)&&String(n.id)===id&&active(n)&&n.machineKey,403,'owner')
    return n
  }
  // A primary key has pairing rights only. Resolve ownership from the stored
  // public key inside the same queue as replacement and revocation.
  async function handle(sub,body,step,device=false){
    clean()
    if(device){
      ensure(['primaryStatus','issue','pending','cancel','approve','reject'].includes(body.action),403,'scope')
      const pub=body.proof?.pub
      ensure(typeof pub==='string'&&pub.length===60,403,'proof')
      sub=db.prepare('SELECT subject FROM masters WHERE pub=?').get(pub)?.subject
      ensure(sub,403,'primary')
    }
    const m=master(sub)
    if(!device&&body.action==='primaryStatus'){
      const own=!!m&&m.id===body.id&&m.pub===body.pub
      return {ok:true,primary:own,number:own?m.number:undefined,assigned:m?.id}
    }
    const set=body.action==='setPrimary'
    ensure(set||m,403,'primary')
    const cmd=signed(body.proof,set?null:m.pub,device||body.action!=='pending')
    ensure(cmd.op===body.action&&(!device||cmd.scope==='pair-v1'),403,'proof')
    if(set){
      step()
      const n=await owner(cmd.id,sub)
      const number=String(randomInt(100000000,1000000000))
      db.prepare('INSERT INTO masters VALUES (?,?,?,?,?) ON CONFLICT(subject) DO UPDATE SET id=excluded.id,machine=excluded.machine,pub=excluded.pub,number=excluded.number')
        .run(sub,cmd.id,n.machineKey,body.proof.pub,number)
      if(m)drop(m.number)
      audit(sub,'primary-set',cmd.id)
      return {ok:true,primary:true,number}
    }
    ensure(cmd.id===m.id,403,'primary')
    if(cmd.op==='unsetPrimary'){
      db.prepare('DELETE FROM masters WHERE subject=?').run(sub)
      drop(m.number)
      audit(sub,'primary-revoked',m.id)
      return {ok:true}
    }
    const checked=device?await owner(m.id,sub):null
    if(device)ensure(checked.machineKey===m.machine,403,'owner')
    if(cmd.op==='primaryStatus')return {ok:true,primary:true,number:m.number,assigned:m.id}
    const item=invites.get(m.number)
    if(cmd.op==='pending'){
      if(!item)return {ok:true,state:'ended'}
      ensure(!cmd.invite||cmd.invite===item.invite,410,'ended')
      const {ref,name,os,until,result,nodeId}=item
      return {ok:true,reserved:!!item.guest,state:result||(ref?'requested':'waiting'),ref,name,os,until,nodeId}
    }
    if(cmd.op==='cancel'){
      ensure(item&&cmd.ref===item.invite&&!item.result,410,'ended')
      drop(m.number)
      audit(sub,'cancelled',m.id)
      return {ok:true}
    }
    const n=checked||await owner(m.id,sub)
    ensure(n.machineKey===m.machine,403,'owner')
    if(cmd.op==='issue'){
      ensure(invites.size<2048,429,'limit')
      const invite=token(),value=code(),until=now()+300000
      save(m.number,{invite,subject:sub,owner:m.id,digest:hash(value),until,failures:0})
      audit(sub,'issued',m.id)
      return {ok:true,number:m.number,invite,code:value,until}
    }
    ensure(['approve','reject'].includes(cmd.op)&&item?.ref&&item.ref===cmd.ref&&!item.result&&now()<item.until,410,'ended')
    if(cmd.op==='reject'){
      item.result='rejected'
      save(m.number,item)
      audit(sub,'rejected',m.id)
      return {ok:true}
    }
    if(cmd.match!==item.match){
      if(++item.failures>=5){item.result='rejected';audit(sub,'locked',m.id)}
      save(m.number,item)
      ensure(false,403,'match')
    }
    const {users}=await request('user')
    const matches=users.filter(u=>u.name===n.user.name)
    ensure(n.user.name&&matches.length===1&&String(matches[0].id)===String(n.user.id),403,'owner')
    ensure(invites.get(m.number)===item&&!item.result&&now()<item.until,410,'ended')
    item.result='registering'
    save(m.number,item)
    audit(sub,'approving',m.id)
    try{
      const {node}=await request('auth/register','POST',{user:n.user.name,authId:item.authId})
      ensure(personal(node,sub)&&String(node.user.id)===String(n.user.id),502,'owner')
      item.nodeId=String(node.id)
      item.result='approved'
      item.until=now()+300000
      save(m.number,item)
      db.prepare('INSERT OR REPLACE INTO receipts VALUES (?,?,?,?)').run(item.ticket,m.number,item.guest,item.until)
      audit(sub,'approved',item.nodeId)
      return {ok:true,nodeId:item.nodeId}
    }catch(e){item.result='uncertain';save(m.number,item);audit(sub,'failed',m.id);throw e}
  }
  let queue=Promise.resolve()
  function enqueue(...args){
    const op=queue.then(()=>handle(...args))
    queue=op.catch(()=>{})
    return op
  }
  return {guest,handle:enqueue,device:body=>enqueue(null,body,null,true),primaryId:sub=>master(sub)?.id,async canWrite(sub,command){
    const m=master(sub)
    if(!m)return true
    if(!command.proof)return false
    const cmd=signed(command.proof,m.pub)
    const {proof,...rest}=command
    return (await owner(m.id,sub)).machineKey===m.machine&&cmd.op==='manage'&&cmd.id===m.id&&JSON.stringify(cmd.command)===JSON.stringify(rest)
  }}
}

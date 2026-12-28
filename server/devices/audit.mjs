import {createHash} from 'node:crypto'
import {ensure} from './inventory.mjs'

const actor=sub=>createHash('sha256').update(sub).digest('hex').slice(0,16)
const id=v=>typeof v==='string'&&/^[1-9]\d{0,19}$/.test(v)?v:null
const categories={
  access:['group','ungroup','grant','rule','peer','mode','serverLink'],
  device:['rename','note','expire','delete','lost','lost-isolated'],
  server:['remove','rename','note','cancel','issue'],
  service:['publish','unpublish'],
  pairing:['timeout','locked','server-requested','withdrawn','requested','primary-set','primary-revoked','cancelled',
    'issued','rejected','server-approved','approving','approved','failed','keys-revoked']
}
const retention=90*86400000
export function journal(db,checkAdmin,now=Date.now){
  db.exec(`CREATE TABLE IF NOT EXISTS security_events(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL,
    event TEXT NOT NULL, result TEXT NOT NULL, node TEXT, detail TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_actor ON security_events(actor,seq)`)
  function prune(){
    db.prepare('DELETE FROM security_events WHERE at<? OR seq<=(SELECT seq FROM security_events ORDER BY seq DESC LIMIT 1 OFFSET 5000)').run(now()-retention)
  }
  prune()
  // Explicit allowlist only. No command bodies, claim material, account
  // identifiers, device names, service URLs, notes, cookies or payloads.
  function record(sub,kind,event,c={},result='ok'){
    if(!sub||!categories[kind]?.includes(event))return
    const detail={}
    if(kind==='access'||kind==='service'){
      if(Number.isInteger(c.port)&&c.port>0&&c.port<=65535)detail.port=c.port
      if(['tcp','udp','https','http'].includes(c.proto))detail.proto=c.proto
      if(Array.isArray(c.ids)){
        detail.count=c.ids.length
        if(c.ids.length<=100)detail.ids=c.ids.map(id).filter(Boolean)
      }
      if(event==='serverLink'&&id(c.from)){
        detail.ids=[c.from]
        if(c.remove===true)detail.revoked=true
      }
      if(c.group)detail.group=true
      if(['grant','rule','peer'].includes(event)&&!c.account&&!c.group&&c.ids?.length===0)detail.revoked=true
      if(c.account)detail.account=true
      if(c.reverse)detail.reverse=true
      if(['account','restricted'].includes(c.mode))detail.mode=c.mode
    }
    const node=id(c.to)||id(c.nodeId)||id(c.id)
    const user=actor(sub),at=now()
    db.prepare('INSERT INTO security_events(at,actor,kind,event,result,node,detail) VALUES(?,?,?,?,?,?,?)')
      .run(at,user,kind,event,result,node,JSON.stringify(detail))
    prune()
  }
  async function track(sub,kind,event,c,task){
    try{
      const result=await task()
      record(sub,kind,event,c)
      return result
    }catch(e){
      record(sub,kind,event,c,e.status===403?'denied':['isolated','unconfirmed','retiring'].includes(e.message)?'partial':'failed')
      throw e
    }
  }
  async function list(sub,c){
    ensure(['mine','site'].includes(c.scope)&&(!c.kind||Object.hasOwn(categories,c.kind)))
    if(c.scope==='site')checkAdmin(sub)
    ensure(c.before===undefined||Number.isSafeInteger(c.before)&&c.before>0)
    const mine=actor(sub)
    const rows=db.prepare(`SELECT * FROM security_events
      WHERE seq<? AND at>=? AND (?='site' OR actor=?) AND (?='' OR kind=?)
      ORDER BY seq DESC LIMIT 51`).all(c.before??Number.MAX_SAFE_INTEGER,now()-retention,c.scope,mine,c.kind||'',c.kind||'')
    const items=rows.slice(0,50).map(row=>({...row,mine:row.actor===mine,detail:JSON.parse(row.detail)}))
    return {ok:true,items,before:rows.length>50?items.at(-1).seq:null}
  }
  return {record,track,list}
}

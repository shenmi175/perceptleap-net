const L=require('./i18n')
// Internal view of one site. Never use display names or IPs as device identities.
const {isIP,BlockList}=require('node:net')
const {lookup}=require('node:dns').promises
const {networkInterfaces}=require('node:os')
const {createHash}=require('node:crypto')
const {server}=require('./site')
const {deadline}=require('./lifetime')
const siteId=createHash('sha256').update(server).digest('hex').slice(0,24)
const osNames={linux:'Linux',windows:'Windows',darwin:'macOS',android:'Android',ios:'iOS'}
function domain(name){
  const host=typeof name==='string'?name.toLowerCase().replace(/\.$/,''):''
  return host.length<=253 && !isIP(host) && host.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s))?host:''
}
function normalize(ip){
  if(typeof ip!=='string'||ip.includes('%'))return ''
  if(isIP(ip)===4)return ip
  if(isIP(ip)===6)return new URL('http://['+ip+']/').hostname.slice(1,-1)
  return ''
}
function node(n){
  const addresses=[...new Set((n.TailscaleIPs||[]).map(normalize).filter(Boolean))]
  const dns=domain(n.DNSName)
  const os=osNames[n.OS]||n.OS||''
  const path=!n.Online?'unknown':n.CurAddr?'direct':n.Active&&n.Relay?'relay':'unknown'
  const nodeId=typeof n.ID==='string'&&n.ID.length?n.ID:null
  return {nodeId,addresses,ip:addresses.find(a=>isIP(a)===4)||addresses[0]||'',dns,
    name:dns.split('.')[0]||n.HostName||L('devices.unnamed'),online:!!n.Online,os,
    type:['Android','iOS'].includes(os)?'mobile':['Windows','Linux','macOS'].includes(os)?'computer':'unknown',
    version:n.Version?.split('-')[0]||'',seen:deadline(n.LastSeen)?.at||0,expiry:deadline(n.KeyExpiry)?.at||0,path,
    idle:!!n.Online&&!n.Active&&!n.CurAddr,region:path==='relay'?n.Relay.toUpperCase():''}
}
function project(status,prefs){
  if(status.BackendState==='NoState')return {state:'NoState',peers:[]}
  const ours=prefs.ControlURL?.replace(/\/$/,'')===server
  if(!ours){
    if(prefs.LoggedOut&&status.BackendState==='NeedsLogin')return {state:'NeedsLogin',peers:[]}
    return {state:'Foreign',peers:[]}
  }
  const state=status.BackendState
  const self=status.Self||{}
  const profile=state!=='NeedsLogin'&&status.User?.[self.UserID]
  const peers=[],shared=[],traffic=[]
  for(const n of Object.values(status.Peer||{})){
    if(state!=='Running'||n.InNetworkMap===false)continue
    if(self.UserID&&self.UserID===n.UserID&&!n.Tags?.length){
      traffic.push({id:n.ID,rx:n.RxBytes,tx:n.TxBytes})
      peers.push(node(n))
      continue
    }
    // A mapped peer may be owned by another user, or carry arbitrary tags.
    // Labels describe known NAS roles only. They never grant access.
    if(!n.ID||!n.InNetworkMap)continue
    const tag=n.Tags?.length===1?n.Tags[0]:null
    const role=tag?.startsWith('tag:islet-server-')?'server':tag==='tag:islet-app'?'app':tag==='tag:islet-storage'?'storage':'shared'
    traffic.push({id:n.ID,rx:n.RxBytes,tx:n.TxBytes})
    shared.push({...node(n),role,...(n.Tags?.length?{type:'server'}:{})})
  }
  const local=node(self)
  const stale=self.Online===false||(status.Health||[]).some(msg=>/not connected to.*control|(?:unable to|could not|cannot|failed to) connect to.*control|not in sync|network is down|no internet/i.test(msg))
  if(stale)for(const peer of [...peers,...shared]){
    peer.online=null;peer.path='unknown';peer.region=''
  }
  if(state==='Stopped'&&!local.nodeId&&typeof prefs.Config?.NodeID==='string')local.nodeId=prefs.Config.NodeID
  return {siteId,state,stale,account:profile?.LoginName||profile?.DisplayName||'',self:local,peers,shared,traffic,
    wantRunning:prefs.WantRunning===true,unattended:!!prefs.ForceDaemon,
    dnsEnabled:prefs.CorpDNS===true,magicDNS:status.CurrentTailnet?.MagicDNSEnabled===true,
    suffix:domain(status.CurrentTailnet?.MagicDNSSuffix||status.MagicDNSSuffix),
    hasWarnings:!!status.Health?.length}
}
function listDevices(snapshot){
  return snapshot.state==='Running'?[snapshot.self,...snapshot.peers,...(snapshot.shared||[])]:[]
}
function resolveDevice(snapshot,ref){
  if(!ref?.nodeId||snapshot.siteId!==ref.siteId)return null
  const matches=listDevices(snapshot).filter(n=>n.nodeId===ref.nodeId)
  return matches.length===1?matches[0]:null
}
// Detect overlap with locally connected subnets. This is not a full route-table audit.
function overlaps(snapshot,target,interfaces){
  const results=new Set()
  for(const entries of Object.values(interfaces)){
    if(!entries||entries.some(i=>snapshot.self.addresses.includes(normalize(i.address))))continue
    for(const {address,cidr,internal} of entries){
      if(internal||!cidr)continue
      const ip=normalize(address)
      const family=isIP(ip)
      const prefix=Number(cidr.split('/')[1])
      if(!family||!Number.isInteger(prefix)||prefix<0||prefix>(family===4?32:128))continue
      const subnet=new BlockList()
      const type=family===4?'ipv4':'ipv6'
      subnet.addSubnet(ip,prefix,type)
      for(const a of target.addresses)if(isIP(a)===family&&subnet.check(a,type))results.add(a)
    }
  }
  return [...results]
}
// Only query the tunnel's local DNS handler for a verified node name.
async function compareDNS(snapshot,ref,result,resolver){
  if(!['ok','partial','unresolved','timeout','conflict'].includes(result.code)||snapshot.stale||!snapshot.self?.online)return result
  const n=resolveDevice(snapshot,ref)
  if(!n?.dns||!snapshot.magicDNS||!snapshot.dnsEnabled||!snapshot.suffix||!n.dns.endsWith('.'+snapshot.suffix))return result
  if(!resolver){
    resolver=new (require('node:dns').promises.Resolver)({timeout:1800,tries:1})
    resolver.setServers(['100.100.100.100'])
  }
  const families=[4,6].filter(f=>n.addresses.some(a=>isIP(a)===f))
  const checks=await Promise.all(families.map(async family=>{
    const expected=n.addresses.filter(a=>isIP(a)===family)
    const known=values=>values.some(a=>isIP(a)===family&&!expected.includes(a))?'conflict':
      expected.every(a=>values.includes(a))?'ok':'missing'
    const system=known(result.actual||[])
    let engine
    try{engine=known((await resolver['resolve'+family](n.dns+'.')).map(normalize))}
    catch(e){engine=['ENOTFOUND','ENODATA'].includes(e.code)?'missing':'unknown'}
    return {family,system,engine}
  }))
  if(result.code==='partial'&&checks.length===2){
    const usable=checks.find(c=>c.system==='ok'&&c.engine==='ok')
    if(usable&&checks.some(c=>c.engine==='missing'&&c.system==='missing'))
      return {...result,code:'ipv'+usable.family,checks}
  }
  return {...result,checks}
}
async function diagnose(snapshot,ref,{query=lookup,interfaces=networkInterfaces(),timeout=4000}={}){
  const n=resolveDevice(snapshot,ref)
  if(!n)return {code:'unavailable'}
  const overlap=overlaps(snapshot,n,interfaces)
  if(!snapshot.dnsEnabled||!snapshot.magicDNS)return {code:'disabled',overlap}
  if(!n.dns||!snapshot.suffix||!n.dns.endsWith('.'+snapshot.suffix)||!n.addresses.length)return {code:'missing',overlap}
  let timer
  try{
    const answers=await Promise.race([
      query(n.dns+'.',{all:true,verbatim:true}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),timeout)})
    ])
    const actual=[...new Set(answers.map(a=>normalize(a.address)).filter(Boolean))]
    const missing=n.addresses.filter(a=>!actual.includes(a))
    const unexpected=actual.filter(a=>!n.addresses.includes(a))
    const code=!actual.length?'unresolved':unexpected.length?'conflict':missing.length?'partial':'ok'
    return {code,actual,missing,unexpected,overlap}
  }catch(e){return {code:e.message==='timeout'?'timeout':'unresolved',overlap}}
  finally{clearTimeout(timer)}
}
// Share in-flight work only. Mutations invalidate older reads, including failed reads.
function reader(read){
  let pending,generation=0
  function get(){
    if(!pending){
      const current=Promise.resolve().then(read)
      pending=current
      current.finally(()=>{if(pending===current)pending=null}).catch(()=>{})
    }
    return pending
  }
  async function status(){
    for(;;){
      const epoch=generation,current=get()
      try{
        const value=await current
        if(epoch===generation)return value
      }catch(error){
        if(epoch===generation)throw error
      }
    }
  }
  return {status,invalidate(){generation++;pending=null}}
}
module.exports={project,listDevices,resolveDevice,diagnose,compareDNS,reader}

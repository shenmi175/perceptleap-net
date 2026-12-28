const L=require('../i18n')
// Main process only. The renderer can select a service ID, never supply
// a URL, change the listener, or choose a destination for a health test.
const {BlockList,isIP}=require('node:net')
const tls=require('node:tls')
const {lookup}=require('node:dns').promises
const {resolveDevice}=require('../network')
const privateIPs=new BlockList()
privateIPs.addSubnet('100.64.0.0',10)
privateIPs.addSubnet('fd7a:115c:a1e0::',48,'ipv6')
const privateAddress=ip=>typeof ip==='string'&&!!isIP(ip)&&!ip.includes('%')&&
  (isIP(ip)===4||ip.toLowerCase().startsWith('fd7a:115c:a1e0:'))&&privateIPs.check(ip,isIP(ip)===6?'ipv6':'ipv4')
const hostLabel=v=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(v)
const normalized=ip=>isIP(ip)===6?new URL('http://['+ip+']/').hostname.slice(1,-1):ip
const current=s=>s?.state==='Running'&&s.siteId&&s.self?.online&&!s.stale&&Array.isArray(s.self.addresses)&&
  s.self.addresses.some(privateAddress)&&s.self.nodeId
const errors=L.table(()=>({
  stale:L('services.changed'),
  offline:L('services.offline'),
  dns:L('services.dns'),
  tls:L('services.certificate'),
  transport:L('services.timeout'),
  failed:L('services.failed'),
  unavailable:L('services.unavailable'),
  unsupported:L('services.unsupported')
}))
function project(s,item){
  const {id,to,port,label,proto,path='',alias='',addresses}=item||{}
  if(!current(s)||typeof id!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)||
    typeof label!=='string'||!label.trim()||[...label].length>40||
    /[\p{Cc}\p{Cf}]/u.test(label)||typeof to!=='string'||!['tcp','udp','https','http'].includes(proto)||
    !Number.isInteger(port)||port<1||port>65535||typeof path!=='string'||path.length>160||
    path&&(!path.startsWith('/')||path.includes('//')||path.slice(1).split('/').some(part=>part&&!/^[\w~-][\w~.-]*$/.test(part)))||
    typeof alias!=='string'||alias&&(proto!=='https'||!hostLabel(alias)||!/^[a-z]/.test(alias))||path&&!['http','https'].includes(proto))return
  const n=resolveDevice(s,{nodeId:to,siteId:s.siteId})
  if(!n||n===s.self||!n.ip||!Array.isArray(n.addresses)||!n.addresses.includes(n.ip)||!Array.isArray(addresses)||!addresses.length||
    !addresses.every(privateAddress)||!n.addresses.every(ip=>privateAddress(ip)&&addresses.map(normalized).includes(ip)&&!s.self.addresses.includes(ip)))return
  const literal=isIP(n.ip)===6?'['+n.ip+']':n.ip
  let address=literal+':'+port,host=''
  if(proto==='https'){
    if(!s.suffix||!n.dns?.endsWith('.'+s.suffix))return
    host=alias?alias+'.'+s.suffix:n.dns
    if(host.length>253||!host.split('.').every(hostLabel)||host.split('.').length<3)return
    address='https://'+host+(port===443?'':':'+port)+(path||'/')
  }
  if(proto==='http')address='http://'+literal+(port===80?'':':'+port)+(path||'/')
  return {id,to,port,label,proto,host,address,name:n.name,online:n.online===true,ip:n.ip}
}

const transient=new Set(['EADDRNOTAVAIL','ENETDOWN','ENETUNREACH','EHOSTUNREACH','ETIMEDOUT','ECONNREFUSED','ECONNRESET','ECONNABORTED','EPIPE'])
function probeTLS({host,ip,port},localAddress,timeoutMs=8000){
  return new Promise((resolve,reject)=>{
    const ca=tls.getCACertificates?.('system')
    const client=tls.connect({host:ip,servername:host,port,localAddress,rejectUnauthorized:true,
      ...(ca?.length?{ca:[...tls.rootCertificates,...ca]}:{})})
    const timeout=setTimeout(()=>client.destroy(Object.assign(Error('timeout'),{code:'ETIMEDOUT'})),timeoutMs)
    client.once('close',()=>{clearTimeout(timeout);reject(Error('failed'))})
    client.once('secureConnect',()=>{
      const expires=Date.parse(client.getPeerCertificate().valid_to)
      client.destroy()
      if(!client.authorized||!Number.isFinite(expires))return reject(Error('tls'))
      resolve({ok:true,code:'trusted',expires})
    })
    client.once('error',e=>{
      if(transient.has(e.code))return reject(Error('transport'))
      reject(Error(/CERT|ISSUER|SELF_SIGNED|VERIFY/.test(e.code||'')?'tls':'failed'))
    })
  })
}
function directory({net,query,launch,copy,resolve=lookup,tlsCheck=probeTLS,enabled=()=>true}){
  let active=false
  async function read(s){
    if(!enabled()||!current(s))return {error:errors.offline}
    const res=await query(s.self.nodeId)
    if(!Array.isArray(res?.items))return res?.login?{login:true}:{error:res?.error||errors.unavailable}
    const fresh=await net.status()
    if(!enabled()||current(fresh)!==current(s)||fresh.siteId!==s.siteId)return {error:errors.stale}
    if(res.items.length>128||new Set(res.items.map(i=>i?.id)).size!==res.items.length)return {error:errors.unavailable}
    const items=res.items.map(item=>project(fresh,item)).filter(Boolean)
    return {ok:true,items,missing:res.items.length-items.length}
  }
  return async command=>{
    const {op,id}=command||{}
    if(!['list','open','copy','check'].includes(op))return {error:errors.unsupported}
    if(active)return {error:L('services.busy')}
    active=true
    try{
      const s=await net.status()
      const list=await read(s)
      if(!list.ok||op==='list')return list
      const item=list.items.find(v=>v.id===id)
      if(!item||!enabled()||!current(s)||item.address!==command.address)throw Error('stale')
      const node=resolveDevice(s,{siteId:s.siteId,nodeId:item.to})
      if(!node||node.ip!==item.ip)throw Error('stale')
      if(op==='copy'){copy(item.address);return {ok:true}}
      if(!item.online)throw Error('offline')
      if(item.proto!=='https'){
        if(item.proto==='udp'||op==='open')throw Error('unsupported')
        return net.service({siteId:s.siteId,nodeId:item.to,port:item.port})
      }
      const currentNode=state=>{
        if(!enabled()||current(state)!==current(s)||state.siteId!==s.siteId)throw Error('stale')
        if(!state.magicDNS||!state.dnsEnabled)throw Error('dns')
        const target=resolveDevice(state,{siteId:s.siteId,nodeId:item.to})
        if(!target?.online||target.ip!==item.ip||!target.addresses?.length||target.dns!==node.dns)throw Error('stale')
        return target
      }
      async function authorize(){
        const state=await net.status()
        currentNode(state)
        const again=await read(state)
        if(!again.items?.some(x=>x.id===id&&x.online&&x.to===item.to&&x.ip===item.ip&&x.address===item.address))throw Error('stale')
      }
      async function routes(){
        currentNode(await net.status())
        let timer,ips
        try{
          ips=await Promise.race([
            resolve(item.host+'.',{all:true,verbatim:true}),
            new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),4000)})
          ])
        }catch{throw Error('dns')}finally{clearTimeout(timer)}
        const state=await net.status(),target=currentNode(state)
        if(!Array.isArray(ips)||!ips.length||ips.some(({address})=>!privateAddress(address)||
          !target.addresses.includes(normalized(address))||!node.addresses.includes(normalized(address))))throw Error('dns')
        const active=new Set(ips.map(a=>normalized(a.address)))
        // Only addresses actually returned by the private resolver qualify.
        const choices=[]
        for(const ip of new Set([item.ip,...active])){
          if(!active.has(ip)||choices.some(r=>isIP(r.ip)===isIP(ip)))continue
          const local=state.self.addresses.find(x=>privateAddress(x)&&isIP(x)===isIP(ip))
          if(local)choices.push({ip,local})
        }
        if(!choices.length)throw Error('stale')
        return choices
      }
      const [first,alternate]=await routes()
      const handshake=(route,timeout)=>tlsCheck({...item,ip:route.ip},route.local,timeout)
      let result,used=first
      try{
        result=await handshake(first,alternate?4000:8000)
      }catch(e){
        // At most one alternate family. Retry only the read-only handshake,
        // never a certificate failure or a request to the application.
        if(e.message!=='transport'||!alternate)throw e
        await authorize()
        used=(await routes()).find(r=>r.ip===alternate.ip&&r.local===alternate.local)
        if(!used)throw Error('stale')
        result=await handshake(used,4000)
      }
      if(!result?.ok||result.code!=='trusted')throw Error('tls')
      await authorize()
      const now=await net.status()
      if(!currentNode(now).addresses.includes(used.ip)||!now.self.addresses.includes(used.local))throw Error('stale')
      if(op==='check')return result
      await launch(item.address)
      return {ok:true}
    }catch(e){return {error:errors[e.message]||errors.unavailable}}
    finally{active=false}
  }
}
module.exports={directory,project,probeTLS}

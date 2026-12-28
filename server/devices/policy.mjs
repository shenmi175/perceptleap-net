import {isIP} from 'node:net'
import {createHash} from 'node:crypto'
const tagFor=name=>'tag:islet-server-'+name
const validName=name=>typeof name==='string'&&/^[a-z](?:[a-z0-9-]{0,45}[a-z0-9])?$/.test(name)
function routes(raw){
 if(typeof raw!=='string'||raw.length>4096)throw Error('invalidRoutes')
 const ports=new Set()
 return raw?raw.split(',').map(item=>{
  const m=/^([1-9]\d{0,4})=([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?):([1-9]\d{0,4})$/.exec(item)
  if(!m||+m[1]>65535||+m[3]>65535||ports.has(m[1])||/^\d+$/.test(m[2])||['agent','localhost','ip6-localhost'].includes(m[2]))throw Error('invalidRoute')
  ports.add(m[1])
  return {port:+m[1],target:m[2]+':'+m[3]}
 }):[]
}
function clients(nodes){
 return nodes.filter(n=>n.user?.id&&!n.tags?.length).map(n=>({
  id:String(n.id),name:n.given_name||n.givenName||n.name,ips:n.ip_addresses||n.ipAddresses||[]
 })).filter(c=>c.ips.length&&c.ips.every(ip=>isIP(ip)&&!ip.includes('%')&&
   (/^100\./.test(ip)&&+ip.split('.')[1]>=64&&+ip.split('.')[1]<=127||/^fd7a:115c:a1e0:/i.test(ip))))
}
function revision(policy,devices){
 return createHash('sha256').update(JSON.stringify([policy,devices])).digest('hex')
}
// Use the immutable OIDC provider ID, never a mutable username or email.
function principal(subject,nodes){
 if(typeof subject!=='string'||!/^https:\/\/[^@\s]+$/.test(subject))return null
 const owners=nodes.filter(n=>!n.tags?.length&&n.user?.provider==='oidc'&&(n.user.providerId??n.user.provider_id)===subject)
 if(!owners.length||new Set(owners.map(n=>n.user.id)).size!==1)return null
 return subject+'@'
}
const portOK=p=>/^[1-9]\d{0,4}$/.test(p)&&+p<=65535
function endpoint(dst){
 const cut=dst.lastIndexOf(':'),ip=dst.slice(0,cut),port=dst.slice(cut+1)
 if(!isIP(ip)||!portOK(port))throw Error('invalid endpoint')
 return {ip,port}
}
// Only exact one-way, one-protocol and one-port managed tag grants
// qualify as server links. Leave broader external rules for manual review.
function serverLink(rule){
 if(rule.action!=='accept'||!['tcp','udp'].includes(rule.proto)||!Array.isArray(rule.src)||rule.src.length!==1||
   !Array.isArray(rule.dst)||rule.dst.length!==1||Object.keys(rule).length!==4)return
 const source=/^tag:islet-server-([a-z0-9-]+)$/.exec(rule.src[0])
 const target=/^tag:islet-server-([a-z0-9-]+):([1-9][0-9]{0,4})$/.exec(rule.dst[0])
 if(!source||!target||!validName(source[1])||!validName(target[1])||source[1]===target[1]||!portOK(target[2]))return
 return {source:source[1],target:target[1],proto:rule.proto,port:+target[2]}
}
function reverseRule(rule){
 if(serverLink(rule))return false
 return ['tcp','udp'].includes(rule.proto)&&rule.src?.length===1&&/^tag:islet-server-[a-z0-9-]+$/.test(rule.src[0])&&
 rule.dst.length>0&&rule.dst.every(d=>!!endpoint(d))
}
function grants(policy,name,devices,owner=null,proto='tcp'){
 const tag=tagFor(name),byPort={},outbound={},accounts=new Set(),other=[]
 function check(ok){if(!ok)throw Error('unmanaged policy')}
 check(validName(name)&&Array.isArray(policy.acls)&&Array.isArray(policy.tagOwners?.[tag])&&!policy.tagOwners[tag].length)
 function collect(map,port,ips){
  const ids=devices.filter(d=>d.ips.some(ip=>ips.includes(ip)))
  const all=ids.flatMap(d=>d.ips)
  check(all.length&&all.length===ips.length&&all.every(ip=>ips.includes(ip)))
  map[port]=[...new Set([...(map[port]||[]),...ids.map(d=>d.id)])]
 }
 for(const rule of policy.acls){
  if(serverLink(rule)){other.push(rule);continue}
  const reverse=rule.src?.includes(tag)
  if(!reverse&&!rule.dst?.some(d=>d.startsWith(tag+':'))){other.push(rule);continue}
  check(rule.action==='accept'&&['tcp','udp'].includes(rule.proto)&&Array.isArray(rule.src)&&rule.dst.length&&
   Object.keys(rule).every(k=>['src','dst','action','proto'].includes(k)))
  if(rule.proto!==proto){other.push(rule);continue}
  if(reverse){
   check(reverseRule(rule))
   const targets=rule.dst.map(endpoint)
   for(const port of new Set(targets.map(t=>t.port)))collect(outbound,port,targets.filter(t=>t.port===port).map(t=>t.ip))
   continue
  }
  for(const dst of rule.dst){
   const port=dst.slice(tag.length+1)
   check(dst.startsWith(tag+':')&&portOK(port)&&!accounts.has(port))
   if(owner&&rule.src.length===1&&rule.src[0]===owner){
    check(!byPort[port]);accounts.add(port);byPort[port]=[]
   }else collect(byPort,port,rule.src)
  }
 }
 return {byPort,outbound,accounts,other}
}
function change(policy,name,devices,port,ids,{owner=null,account=false,reverse=false,proto='tcp'}={}){
 const {byPort,outbound,accounts,other}=grants(policy,name,devices,owner,proto)
 if(!['tcp','udp'].includes(proto)||!Number.isInteger(port)||!portOK(port)||!Array.isArray(ids)||ids.some(id=>!devices.some(d=>d.id===id))||
    account&&(!owner||reverse||ids.length))throw Error('invalid grant')
 if(reverse)outbound[port]=ids
 else{
  byPort[port]=ids
  if(account)accounts.add(String(port))
  else accounts.delete(String(port))
 }
 const addresses=list=>devices.filter(c=>list.includes(c.id)).flatMap(c=>c.ips).sort()
 const tag=tagFor(name)
 for(const [p,list] of Object.entries(byPort)){
  const src=accounts.has(p)?[owner]:addresses(list)
  if(src.length)other.push({action:'accept',proto,src,dst:[tag+':'+p]})
 }
 for(const [p,list] of Object.entries(outbound)){
  if(list.length)other.push({action:'accept',proto,src:[tag],dst:addresses(list).map(ip=>ip+':'+p)})
 }
 return {...policy,acls:other}
}
export {routes,validName,clients,revision,tagFor,grants,change,principal,reverseRule,serverLink}

import {isIP} from 'node:net'
import {createHash} from 'node:crypto'
const tagFor=name=>'tag:islet-server-'+name
const validName=name=>typeof name==='string'&&/^[a-z](?:[a-z0-9-]{0,45}[a-z0-9])?$/.test(name)
function routes(raw){
 if(typeof raw!=='string'||raw.length>4096)throw Error('请检查端口映射。')
 const ports=new Set()
 return raw?raw.split(',').map(item=>{
  const m=/^([1-9]\d{0,4})=([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?):([1-9]\d{0,4})$/.exec(item)
  if(!m||+m[1]>65535||+m[3]>65535||ports.has(m[1])||/^\d+$/.test(m[2])||['agent','localhost','ip6-localhost'].includes(m[2]))throw Error('检查 Docker 别名和端口范围，私网端口不能重复。')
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
// Only rewrite explicit TCP grants with exactly this tag. Preserve other ACLs verbatim.
function grants(policy,name,devices){
 const tag=tagFor(name), byPort={},other=[]
 if(!validName(name)||!Array.isArray(policy.acls)||!Array.isArray(policy.tagOwners?.[tag])||policy.tagOwners[tag].length!==0)throw Error('未找到专属服务器标签。')
 for(const rule of policy.acls){
  if(!rule.dst?.some(d=>d.startsWith(tag+':'))){other.push(rule);continue}
  const ids=devices.filter(c=>c.ips.some(ip=>rule.src.includes(ip)))
  const ips=ids.flatMap(c=>c.ips)
  if(rule.action!=='accept'||rule.proto!=='tcp'||Object.keys(rule).some(k=>!['src','dst','action','proto'].includes(k))||
    ips.length!==rule.src.length||!ips.every(ip=>rule.src.includes(ip))||
    !rule.dst.every(d=>d.startsWith(tag+':')&&/^[1-9]\d{0,4}$/.test(d.slice(tag.length+1))&&+d.slice(tag.length+1)<=65535))
   throw Error('存在手工规则或失效地址，请在控制端核对。')
  for(const dst of rule.dst){
   const key=dst.slice(tag.length+1)
   byPort[key]=[...new Set([...(byPort[key]||[]),...ids.map(c=>c.id)])]
  }
 }
 return {byPort,other}
}
function change(policy,name,devices,port,ids){
 const {byPort,other}=grants(policy,name,devices)
 if(!Number.isInteger(port)||port<1||port>65535||!Array.isArray(ids)||ids.some(id=>!devices.some(d=>d.id===id)))throw Error('设备或端口无效。')
 byPort[port]=ids
 for(const [p,list] of Object.entries(byPort)){
  if(list.length)other.push({action:'accept',proto:'tcp',src:devices.filter(c=>list.includes(c.id)).flatMap(c=>c.ips).sort(),dst:[tagFor(name)+':'+p]})
 }
 return {...policy,acls:other}
}
export {routes,validName,clients,revision,tagFor,grants,change}

// A single explicit TCP handshake from a local tunnel address. No DNS or payload.
const {BlockList,isIP,createConnection}=require('node:net')
const {resolveDevice}=require('../network')
const mesh=new BlockList()
mesh.addSubnet('100.64.0.0',10)
mesh.addSubnet('fd7a:115c:a1e0::',48,'ipv6')
function handshake(options){
 return new Promise(resolve=>{
   const socket=createConnection(options)
   function finish(code){socket.destroy();resolve(code)}
   socket.once('connect',()=>finish('connected'))
   socket.once('error',e=>finish(({ECONNREFUSED:'refused',ETIMEDOUT:'timeout',ENETUNREACH:'unreachable',EHOSTUNREACH:'unreachable'})[e.code]||'failed'))
   // Allow the original handshake to survive route convergence after wake or join.
   socket.setTimeout(8500,()=>finish('timeout'))
 })
}
function serviceCheck(status,dial=handshake){
 let busy=false
 return async ref=>{
   const port=ref?.port
   if(!Number.isInteger(port)||port<1||port>65535)return {code:'invalid'}
   if(busy)return {code:'busy'}
   busy=true
   try{
     const target=async()=>{
       const s=await status(),n=resolveDevice(s,ref)
       if(s.stale||!s.self?.online||!s.self.nodeId||!n?.online||n===s.self||!n.ip)throw Error()
       const family=isIP(n.ip),type=family===6?'ipv6':'ipv4'
       if(!family||!mesh.check(n.ip,type)||!n.addresses.includes(n.ip)||s.self.addresses.includes(n.ip))throw Error()
       const localAddress=s.self.addresses.find(a=>isIP(a)===family&&mesh.check(a,type))
       if(!localAddress)throw Error()
       return {localAddress,host:n.ip,port,family,owner:s.self.nodeId}
     }
     const first=await target()
     const {owner,...options}=first
     const code=await dial(options)
     if(JSON.stringify(first)!==JSON.stringify(await target()))return {code:'changed'}
     return {code}
   }catch{return {code:'unavailable'}}
   finally{busy=false}
 }
}
module.exports={serviceCheck,handshake}

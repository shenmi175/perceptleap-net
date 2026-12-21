// Native launch targets come from the current engine snapshot, never a renderer URL.
const {resolveDevice}=require('../network')
const {isIPv4}=require('node:net')
function destination(snapshot,ref,platform=process.platform){
 const n=resolveDevice(snapshot,ref)
 if(!n||!snapshot.self?.nodeId||n===snapshot.self||snapshot.stale||!snapshot.self?.online||!n.online||
    !snapshot.siteId||snapshot.self.nodeId!==ref.owner||ref.ip!==n.ip||
    !isIPv4(n.ip)||!n.addresses.includes(n.ip)||snapshot.self.addresses.includes(n.ip))return
 const [a,b]=n.ip.split('.').map(Number)
 if(a!==100||b<64||b>127)return
 if(ref.kind==='storage'&&n.role==='storage')return platform==='win32'?'\\\\'+n.ip:'smb://'+n.ip+'/'
 if(ref.kind==='web'&&n.role==='app')return 'https://'+n.ip+'/'
 if(ref.kind==='rdp'&&!n.role&&/^windows$/i.test(n.os))return 'rdp://'+n.ip
}
async function access(ref,net,confirm,shell,copy){
 const target=destination(await net.status(),ref)
 const changed={error:'目标已变化或不可用，请刷新设备列表。'}
 if(!target)return changed
 if(ref.copy===true){copy(target);return {ok:true}}
 if(!await confirm('使用系统应用打开？',target+'\n只连接你信任的设备。系统可能使用已保存的登录凭据。'))return {cancel:true}
 if(destination(await net.status(),ref)!==target)return changed
 try{
   if(process.platform==='win32'&&ref.kind==='rdp'){
     const exe=require('node:path').join(process.env.SystemRoot,'System32','mstsc.exe')
     await new Promise((resolve,reject)=>{
       const child=require('node:child_process').spawn(exe,['/v:'+ref.ip],{stdio:'ignore',detached:true})
       child.once('error',reject)
       child.once('spawn',()=>{child.unref();resolve()})
     })
   }else if(process.platform==='win32'&&ref.kind==='storage'){
     if(await shell.openPath(target))throw Error()
   }else await shell.openExternal(target)
   return {ok:true}
 }catch{return {error:'未能打开，请检查系统是否安装了对应应用，或复制地址手动访问。'}}
}
module.exports={access,destination}

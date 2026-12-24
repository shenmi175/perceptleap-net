// Management credentials never leave the main process. All requests have a fixed origin and path.
const https=require('node:https')
const {server,fingerprint}=require('../site')
const base=server+'/_islet/devices/'
const messages={
  fleetAdmin:'仅服务器管理员可管理服务。',
  unsupported:'服务器未支持自动备份。',backupAdmin:'仅服务器备份管理员可查看。',backupFailed:'备份服务暂不可用或校验失败，请刷新。',
  primary:'仅已验证的主设备可以执行此操作。',owner:'请用本机所属账号重新登录，并确认本机在线。',match:'核对数字不匹配，请查看新设备上的六位数字。',ended:'配对已结束，请重新生成。',
  proof:'设备签名无效，请校准系统时间或重新设置主设备。',reauth:'需要重新登录并验证身份。',replay:'请求已处理，请刷新。',
  stale:'设备信息已变化，请刷新后重试。',duplicate:'该设备名称已被使用。',online:'设备仍在线，请确认服务端已升级并重新操作。',
  referenced:'策略引用了此设备的地址，请管理员先检查并移除授权。',
  forbidden:'当前身份没有设备管理权限。',unavailable:'设备已移除或不属于当前账号。',
  policy:'无法核实网络访问策略，未执行删除。',invalid:'请检查输入内容。',controller:'控制端操作失败，请刷新并核对设备状态。'
}
async function request(partition,command){
  const cookies=await partition.cookies.get({url:base,name:'__Host-islet-session'})
  const cookie=cookies.find(c=>c.secure&&c.httpOnly&&c.hostOnly&&/^[a-f0-9]{64}$/.test(c.value))
  if(!cookie)return {login:true}
  return new Promise((resolve,reject)=>{
    const req=https.request(base+'v1',{method:'POST',signal:AbortSignal.timeout(25000),headers:{
      cookie:cookie.name+'='+cookie.value,'content-type':'application/json','x-islet-client':'desktop'
    }},res=>{
      let body=''
      res.setEncoding('utf8')
      res.on('data',chunk=>{body+=chunk;if(body.length>(command.action==='backup'&&command.op==='export'?24*1048576:1048576))res.destroy(Error('Oversize'))})
      res.on('error',reject)
      res.on('end',()=>{
        if(res.statusCode===401)return resolve({login:true})
        let result
        try{result=JSON.parse(body)}catch{}
        if(res.statusCode===200&&(result?.ok||Array.isArray(result?.devices)))return resolve(result)
        resolve({denied:result?.error==="backupAdmin"||result?.error==="forbidden",temporary:res.statusCode>=500||res.statusCode===429,error:(command.action==='fleet'&&({unsupported:'请先升级设备服务。',policy:'现有网络策略无法安全合并，请在控制端核对。',invalid:'请检查服务器名称、服务端口和授权设备。',duplicate:'名称已被使用，请检查现有服务器或待接入记录。'})[result?.error])||messages[result?.error]||'设备管理服务暂不可用，请稍后刷新。'})
      })
    })
    req.on('error',reject)
    req.end(JSON.stringify(command))
  })
}
function management(partition,identity,net,confirm,send=request){
  let writing=false
  async function list(){
    const result=await send(partition,{action:'list'})
    if(result.login&&await identity.renew())return send(partition,{action:'list'})
    return result
  }
  async function handle(input,initialize=false){
    const {action,id,value,revision}=input||{}
    if(action==='authorize'){identity.open(base+'login');return {ok:true}}
    if(!['list','rename','note','expire','delete'].includes(action))throw Error('Invalid input')
    const write=action!=='list'
    if(write&&writing)return {error:'正在处理上一项操作。'}
    if(write)writing=true
    try{
      const s=await net.status().catch(()=>null)
      const current=s?.self?.nodeId
      if(write){
        if(!current||!['Running','Stopped'].includes(s.state))return {error:'无法确认本机设备身份，请检查网络服务。'}
        if(typeof value!=='string'||typeof id!=='string'||typeof revision!=='string')throw Error('Invalid input')
        const check=await list()
        if(!check.devices)return check
        if(!check.devices.some(n=>n.id===current))return {error:'管理身份与本机不匹配。'}
        if(!check.devices.some(n=>n.id===id&&n.revision===revision))return {error:messages.stale}
        if(action==='expire'||action==='delete'){
          if(current===id)return {error:'不能从这里移除本机，请使用本机断开或卸载选项。'}
          const text=action==='delete'?'删除将中断私网连接并清理该设备的专属服务器授权。再次接入需要重新注册，私网地址可能变化。':'此设备需要重新登录才能再次连接。'
          if(!await confirm((action==='delete'?'移除设备':'使设备下线')+'「'+value+'」？',text))return {cancel:true}
        }
      }
      const response=write?await send(partition,{action,id,value,revision,...(action==='delete'?{allowOnline:true}:{})}):await list()
      if(response.devices){
        if(current&&!response.devices.some(n=>n.id===current))return {error:'当前管理账号与本机组网身份不匹配，请清除应用内会话后使用正确账号。'}
        let enrolled=!initialize
        if(fingerprint&&initialize&&s.state==='Running'&&response.devices.some(n=>n.id===current&&n.online)){
          const result=await send(partition,{action:'enroll',fingerprint,id:current}).catch(()=>null)
          enrolled=!!result?.ok
        }
        return {enrolled,devices:response.devices.map(n=>({...n,current:n.id===current})),writable:(!response.primaryId||response.primaryId===current)&&!!current&&['Running','Stopped'].includes(s.state)}
      }
      if(response.ok)net.invalidate()
      return response
    }catch{return {temporary:true,error:'无法完成设备操作，请检查连接并刷新状态。'}}
    finally{if(write)writing=false}
  }
  return {handle,logout:()=>send(partition,{action:'logout'}).catch(()=>{})}
}
module.exports={management,base,request}

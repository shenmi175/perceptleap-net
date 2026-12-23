const {commands}=require("./install")
const {request}=require('../devices/client')
let ticket,session,busy=false
async function handle(value,auth,confirm,origin,copy){
 const {op,name,port,ids,routes,revision,network}=value
 if(op==="copyCode"||op==="copyCommand"){
  if(!ticket||ticket.until<Date.now()||ticket.name!==name)return {error:"接入码已失效。"}
  if(op==="copyCommand"&&!Object.hasOwn(ticket.commands,value.mode))return {error:"请选择部署方式。"}
  copy(op==="copyCode"?ticket.code:ticket.commands[value.mode],true);return {ok:true}
 }
 if(busy)return {error:'操作正在进行，请稍后刷新。'}
 busy=true
 try{
  if(op==='list'){
   if(value.passive&&!session&&!auth.partition)return {login:true}
   let result=await request(session||auth.partition,{action:'fleet',op})
   if(result.login){
    session=null
    if(value.login)session=await auth.stepUp()
    else if(!value.passive&&await auth.renew())session=auth.partition
    if(session)result=await request(session,{action:'fleet',op})
   }
   if(ticket&&result.servers){
    const pending=result.servers.find(s=>s.pending&&s.name===ticket.name&&s.until===ticket.until&&s.until>Date.now())
    if(pending)pending.canCopy=true
    else ticket=null
   }
   return result
  }
  if(!['issue','cancel','grant'].includes(op)||!/^[a-z](?:[a-z0-9-]{0,45}[a-z0-9])?$/.test(name))return {error:'服务器名称应以小写字母开头，最多 47 位。'}
  if(op==='issue'&&(!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/.test(network)||['host','bridge','none'].includes(network)||typeof routes!=='string'||!/^[a-z0-9=:,-]*$/.test(routes)))return {error:'请检查专用 Docker 网络和端口映射。'}
  if(op==='issue'){
   const ports=new Set()
   for(const item of routes?routes.split(','):[]){
    const match=/^([1-9]\d{0,4})=([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?):([1-9]\d{0,4})$/.exec(item)
    if(!match||ports.has(match[1])||+match[1]>65535||+match[3]>65535||/^\d+$/.test(match[2])||['agent','ip6-localhost','localhost'].includes(match[2]))return {error:'请填写容器别名和 1–65535 的端口，私网端口不能重复。'}
    ports.add(match[1])
   }
  }
  const detail=op==='grant'?name+' · TCP '+port+'\n允许的设备编号 '+(ids.join('、')||'无，撤销此端口的专属授权'):name+' · '+origin
  if(!await confirm({issue:'生成一次性接入码？',cancel:'取消待接入服务器？',grant:'更新端口授权？'}[op],detail+'\n请重新验证管理员身份。'))return {cancel:true}
  const verified=await auth.stepUp()
  if(!verified)return {cancel:true}
  const result=await request(verified,{action:'fleet',op,name,port,ids,routes,revision})
  if(result.ok){
   session=verified
   if(op==="cancel"&&ticket?.name===name)ticket=null
   if(op==='issue'){
    const options=commands(origin,name,network,routes)
    ticket={code:result.code,name,until:result.until,commands:options}
    return {ok:true,until:result.until,commands:options}
   }
  }
  return result
 }finally{busy=false}
}
module.exports={handle,clear(){session=null;ticket=null}}

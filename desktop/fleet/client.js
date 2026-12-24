const {request}=require('../devices/client')
let session,busy=false,epoch=0
async function handle(value,auth,confirm,origin,copy){
 const {op,name,port,ids,revision}=value
 if(busy)return {error:'操作正在进行，请稍后刷新。'}
 const passive=op==='list'&&value.passive
 if(!passive){busy=true;epoch++}
 const version=epoch
 try{
  if(op==='list'){
   if(value.passive&&!session&&!auth.partition)return {login:true}
   let result=await request(session||auth.partition,{action:'fleet',op})
   if(passive&&version!==epoch)return {}
   if(result.login){
    session=null
    if(value.login)session=await auth.stepUp()
    else if(!value.passive&&await auth.renew())session=auth.partition
    if(session)result=await request(session,{action:'fleet',op})
   }
   return result
  }
  const titles={group:'保存设备分组？',ungroup:'删除分组并撤销关联授权？',cancel:'取消待接入服务器？',grant:'更新端口授权？',rename:'更改私网名称？',note:'保存服务器备注？',remove:'从网络移除服务器？'}
  if(!Object.hasOwn(titles,op)||!['group','ungroup'].includes(op)&&!/^[a-z](?:[a-z0-9-]{0,45}[a-z0-9])?$/.test(name))return {error:'请检查服务器名称。'}
  const {nodeId,account,reverse,proto='tcp',group,label}=value
  let detail=(name||label)+' · '+origin
  if(op==='group'||op==='ungroup')detail+='\n关联规则 '+value.count+' 条。成员变更会同步影响所有关联端口。'
  if(op==='grant'){
   if(!Array.isArray(ids)||!Number.isInteger(port)||port<1||port>65535)return {error:'请检查授权端口。'}
   detail+='\n'+(reverse?'服务器 → 个人设备':'个人设备 → 服务器')+' · '+proto.toUpperCase()+' '+port+'\n'+
    (group?'动态分组 · '+label:account?'当前账号所有个人设备，包含未来加入的设备':ids.length?'设备编号 '+ids.join('、'):'撤销此方向和端口的专属授权')
  }else if(op==='remove')detail+='\n将撤销双向专属授权并断开连接。重新接入需要再次配对。'
  else if(op==='rename')detail+='\n新名称 '+value.value+'，私网域名将随之改变。'
  if(!await confirm(titles[op],detail+'\n请验证管理员身份。'))return {cancel:true}
  const verified=await auth.stepUp()
  if(!verified)return {cancel:true}
  const result=await request(verified,{action:'fleet',op:op==='grant'&&(proto==='udp'||group)?'rule':op,name,port,ids,revision,nodeId,account,reverse,proto,group,label,value:value.value})
  if(result.ok)session=verified
  return result
 }finally{if(!passive)busy=false}
}
module.exports={handle,clear(){epoch++;session=null}}

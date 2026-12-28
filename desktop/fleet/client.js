const L=require('../i18n')
// Every mutation requires the short-lived, single-use OIDC step. Reads
// (including impact previews) reuse a session and never pop up a login.
const {request}=require('../devices/client')
let session,busy=false,epoch=0
const titles=L.table(()=>({
 group:L('confirm.group'),ungroup:L('confirm.deleteGroup'),cancel:L('confirm.cancelServer'),
 grant:L('confirm.grant'),rename:L('confirm.rename'),note:L('confirm.note'),remove:L('confirm.remove'),
 serverLink:L('confirm.link'),peer:L('confirm.peer'),mode:L('confirm.mode'),publish:L('confirm.publish'),unpublish:L('confirm.unpublish')
}))
async function handle(value,auth,confirm,origin){
 const {op,name,port,ids,revision,nodeId,account,reverse,proto='tcp',group,label,to,mode}=value
 if(busy)return {error:L('confirm.busy')}
 const passive=op==='list'&&value.passive
 if(!passive){busy=true;epoch++}
 const version=epoch
 async function read(command){
   if(passive&&!session&&!auth.partition)return {login:true}
   let result=await request(session||auth.partition,command)
   if(version!==epoch)return {}
   if(result.login&&session){
     session=null
     result=await request(auth.partition,command)
   }
   if(result.login&&!passive){
     if(value.login)session=await auth.stepUp()
     else if(await auth.renew())session=auth.partition
     if(session)result=await request(session,command)
   }
   return version===epoch?result:{}
 }
 try{
  if(op==='list')return await read({action:'fleet',op})
  if(op==='events')return await read({action:'events',scope:value.scope,kind:value.kind,before:value.before})
  if(!Object.hasOwn(titles,op))return {error:L('confirm.unavailable')}
  if(['cancel','grant','rename','note','remove'].includes(op)&&!/^[a-z](?:[a-z0-9-]{0,45}[a-z0-9])?$/.test(name))
    return {error:L('confirm.name')}
  let detail=(name||label||L('common.name'))+' · '+origin
  const command={action:'fleet',op:op==='grant'&&(proto==='udp'||group)?'rule':op,
    name,port,ids,revision,nodeId,account,reverse,proto,group,label,value:value.value,to}
  if(op==='group'||op==='ungroup')detail+=L('confirm.linked',{count:value.count})
  if(op==='grant'||op==='peer'){
   if(!Array.isArray(ids)||!Number.isInteger(port)||port<1||port>65535||!['tcp','udp'].includes(proto))return {error:L('confirm.port')}
   if(op==='peer')detail+=L('confirm.target',{id:to,name:value.target})
   else detail+='\n'+(reverse?L('confirm.outgoing'):L('confirm.incoming'))
   detail+=' · '+proto.toUpperCase()+' '+port+'\n'+
    (group?L('confirm.groupName',{name:label}):account?L('confirm.account'):ids.length?L('confirm.ids',{devices:L.list(ids)}):L('confirm.revoke'))
   if(op==='peer'&&value.cross)detail+=L('confirm.cross',{count:value.cross})
   if(op==='peer')detail+='\n'+(mode==='account'?L('confirm.draft'):L('confirm.effective'))
  }else if(op==='serverLink'){
   if(!['tcp','udp'].includes(proto)||typeof value.remove!=='boolean'||!Number.isInteger(port)||port<1||port>65535||
     ![value.from,to].every(id=>typeof id==='string'&&/^[1-9]\d{0,19}$/.test(id))||value.from===to)return {error:L('confirm.serverPort')}
   Object.assign(command,{from:value.from,remove:value.remove})
   detail+=L('confirm.serverLink',{action:value.remove?L('common.revoke'):L('confirm.allow'),source:value.from,destination:to,protocol:proto.toUpperCase(),port})
  }else if(op==='mode'){
   const result=await read({action:'fleet',op:'previewMode',mode,revision})
   if(!result.preview)return result
   const v=result.preview
   command.mode=v.mode
   command.confirmation=v.confirmation
   detail+=L('confirm.site',{count:v.devices})
   detail+=v.mode==='account'?L('confirm.restore',{count:v.rules}):
     L('confirm.restrict',{count:v.rules,cross:v.cross})
  }else if(op==='publish'||op==='unpublish'){
   Object.assign(command,{id:value.id,path:value.path,alias:value.alias})
   detail+=L('confirm.entry',{id:to,protocol:proto.toUpperCase(),port})
  }else if(op==='remove')detail+=L('confirm.removeHint')
  else if(op==='rename')detail+=L('confirm.renameHint',{name:value.value})
  const withdraw=(op==='grant'||op==='peer')&&!account&&!group&&!ids.length
  const draft=op==='peer'&&mode==='account'
  if(op==='mode'||op==='serverLink'&&value.remove||['group','ungroup'].includes(op)&&value.count>0||
    (op==='grant'||op==='peer')&&!draft&&(value.existing||withdraw)){
    detail+=L('confirm.existing')
  }
  const title=withdraw?(draft?L('confirm.removeDraft'):L('confirm.revokePort')):titles[op]
  if(!await confirm(title,L('confirm.admin',{detail})))return {cancel:true}
  const verified=await auth.stepUp()
  if(!verified||version!==epoch)return {cancel:true}
  const result=await request(verified,command)
  if(result.ok&&version===epoch)session=verified
  return result
 }finally{if(!passive)busy=false}
}
module.exports={handle,clear(){epoch++;session=null}}

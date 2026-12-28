const L=require('../i18n')
// Management credentials never leave the main process. All requests have a fixed origin and path.
const https=require('node:https')
const {server,fingerprint}=require('../site')
const base=server+'/_islet/devices/'
const messages=L.table(()=>({
  fleetAdmin:L('errors.fleetAdmin'),unmapped:L('errors.unmapped'),
  capacity:L('errors.capacity'),self:L('errors.self'),
  retiring:L('errors.retiring'),
  isolated:L('errors.isolated'),
  unconfirmed:L('errors.unconfirmed'),
  unsupported:L('errors.backupUnsupported'),backupAdmin:L('errors.backupAdmin'),backupFailed:L('errors.backupFailed'),
  primary:L('errors.primary'),owner:L('errors.owner'),match:L('errors.match'),ended:L('errors.ended'),
  proof:L('errors.proof'),reauth:L('errors.reauth'),replay:L('errors.replay'),
  stale:L('errors.stale'),duplicate:L('errors.duplicate'),online:L('errors.online'),
  referenced:L('errors.referenced'),
  forbidden:L('errors.forbidden'),unavailable:L('errors.unavailable'),
  policy:L('errors.policy'),invalid:L('errors.invalid'),controller:L('errors.controller')
}))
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
        resolve({partial:['isolated','unconfirmed','retiring'].includes(result?.error),denied:result?.error==="backupAdmin"||result?.error==="forbidden",temporary:res.statusCode>=500||res.statusCode===429,error:(command.action==='fleet'&&({unsupported:L('errors.unsupported'),policy:L('errors.policyConflict'),invalid:L('errors.invalidService'),duplicate:L('errors.duplicateService')})[result?.error])||messages[result?.error]||L('errors.managementOffline')})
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
    if(!['list','rename','note','expire','delete','lost'].includes(action))throw Error('Invalid input')
    const write=action!=='list'
    if(write&&writing)return {error:L('errors.busy')}
    if(write)writing=true
    try{
      const s=await net.status().catch(()=>null)
      const current=s?.self?.nodeId
      if(write){
        if(!current||!['Running','Stopped'].includes(s.state))return {error:L('errors.identity')}
        if(typeof value!=='string'||typeof id!=='string'||typeof revision!=='string')throw Error('Invalid input')
        const check=await list()
        if(!check.devices)return check
        if(!check.devices.some(n=>n.id===current))return {error:L('errors.mismatch')}
        if(!check.devices.some(n=>n.id===id&&n.revision===revision))return {error:messages.stale}
        if(action==='lost'){
          const target=check.devices.find(n=>n.id===id)
          if(current===id||!check.recovery||target.name!==value)return {error:messages.stale}
          if(!await confirm(L('devices.confirmLost',{device:target.name}),
           L('devices.lostEffects')))return {cancel:true}
          const verified=await identity.stepUp()
          if(!verified)return {cancel:true}
          const fresh=await net.status()
          if(fresh.siteId!==s.siteId||fresh.self?.nodeId!==current)return {error:messages.stale}
          const result=await send(verified,{action,id,value,revision,localId:current})
          net.invalidate()
          return result
        }
        if(action==='expire'||action==='delete'){
          if(current===id)return {error:L('devices.removeSelf')}
          const text=action==='delete'?L('devices.removeEffects'):L('devices.expireEffects')
          if(!await confirm(L(action==='delete'?'devices.removeNamed':'devices.disconnectNamed',{name:value}),text))return {cancel:true}
        }
      }
      const response=write?await send(partition,{action,id,value,revision,...(action==='delete'?{allowOnline:true}:{})}):await list()
      if(response.devices){
        if(current&&!response.devices.some(n=>n.id===current))return {error:L('devices.accountMismatch')}
        let enrolled=!initialize
        if(fingerprint&&initialize&&s.state==='Running'&&response.devices.some(n=>n.id===current&&n.online)){
          const result=await send(partition,{action:'enroll',fingerprint,id:current}).catch(()=>null)
          enrolled=!!result?.ok
        }
        return {enrolled,...(response.recovery?{recovery:true}:{}),devices:response.devices.map(n=>({...n,current:n.id===current})),writable:!response.primaryRequired&&(!response.primaryId||response.primaryId===current)&&!!current&&['Running','Stopped'].includes(s.state)}
      }
      if(response.ok)net.invalidate()
      return response
    }catch{return {temporary:true,error:L('devices.operationFailed')}}
    finally{if(write)writing=false}
  }
  return {handle,logout:()=>send(partition,{action:'logout'}).catch(()=>{})}
}
module.exports={management,base,request}

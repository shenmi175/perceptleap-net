const L=require('./i18n')
// Only the main process sees provider cookies, raw session IDs and user records.
const {randomBytes,createHmac}=require('node:crypto')
const {issuer}=require('./site')
const root=issuer+'/api/v3/core/'
const endpoint=root+'authenticated_sessions/'
const secret=randomBytes(32)
const validId=id=>typeof id==='string'&&/^([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id)
const options=()=>({credentials:'include',redirect:'error',signal:AbortSignal.timeout(6500)})
async function read(partition,lookup){
  const cookies=await partition.cookies.get({url:endpoint})
  const cookie=cookies.find(c=>c.name==='authentik_session'&&c.httpOnly&&c.secure)
  if(!cookie)return {login:true}
  const get=async url=>{
    const res=await partition.fetch(url,options())
    if(!res.ok)throw Error('Unavailable')
    return res.json()
  }
  const {user}=await get(root+'users/me/')
  if(!Number.isInteger(user?.pk)||!user.username)throw Error('Unknown account')
  const url=new URL(endpoint)
  url.searchParams.set('user__username',user.username)
  url.searchParams.set('page_size','100')
  const {results,pagination}=await get(url.href)
  const own=results.filter(s=>s.user===user.pk&&validId(s.uuid))
  const current=own.filter(s=>s.current===true)
  if(current.length!==1)throw Error('Unknown session')
  const sessions=own.filter(s=>s.current===false&&Date.parse(s.expires)>Date.now()).map(s=>{
    const ua=s.user_agent
    const key=createHmac("sha256",secret).update(JSON.stringify([user.pk,current[0].uuid,s.uuid])).digest("hex")
    lookup?.set(key,s.uuid)
    return {
      id:key,
      label:[ua?.os?.family,ua?.user_agent?.family].filter(Boolean).join(' · ')||L('session.other'),
      lastUsed:s.last_used,expires:s.expires
    }
  })
  const remembered=cookie.expirationDate?cookie.expirationDate*1000:0
  const expires=Math.min(Date.parse(current[0].expires),remembered||Infinity)
  return {name:user.username,remembered:!!remembered,expires:Number.isFinite(expires)?expires:null,
    more:!!pagination?.next,sessions}
}
async function manage(partition,id,confirm){
  try{
    const info=await read(partition)
    if(id===undefined)return info
    const selected=info.sessions?.find(s=>s.id===id)
    if(!selected)return {error:L('session.changed')}
    if(!await confirm(L('session.confirmRevoke',{name:selected.label}),L('session.revokeHint')))return {cancel:true}
    const lookup=new Map()
    await read(partition,lookup)
    const target=lookup.get(id)
    if(!target)return {error:L('session.changed')}
    const cookies=await partition.cookies.get({url:endpoint})
    const csrf=cookies.find(c=>c.name==='authentik_csrf'&&c.secure)
    if(!csrf)throw Error('CSRF unavailable')
    const res=await partition.fetch(endpoint+target+'/',{...options(),method:'DELETE',
      headers:{'X-CSRFToken':csrf.value,Origin:issuer,Referer:issuer+'/'}})
    if(res.status!==204)throw Error('Rejected')
    return {ok:true}
  }catch{return {error:L('session.checkError')}}
}
module.exports={manage}

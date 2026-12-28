import {open} from 'node:fs/promises'
import {createServer} from 'node:http'
import {Failure,ensure} from './inventory.mjs'
import {prefix} from './session.mjs'
import {completePage} from './messages.mjs'

export function api(origin,auth,manage,site,pairs,rotation=()=>null,backup,fleet,releaseDir='/data/native-release'){
  return createServer({requestTimeout:15000},async(req,res)=>{
    res.setHeader('cache-control','no-store')
    res.setHeader('referrer-policy','no-referrer')
    res.setHeader('x-content-type-options','nosniff')
    res.setHeader('content-security-policy',"default-src 'none'; frame-ancestors 'none'")
    res.setHeader('content-type','application/json; charset=utf-8')
    try{
      const url=new URL(req.url,origin)
      ensure(url.origin===origin&&url.pathname.startsWith(prefix),404,'missing')
      const route=url.pathname.slice(prefix.length)
      if(req.method==='GET'){
        if(site&&route==='discovery')return res.end(JSON.stringify(site.describe(url.searchParams.get('nonce'))))
        if(route==='health')return res.end('{"ok":true}')
        if(pairs&&route==='reauth')return await auth.login(req,res,false,true)
        if(route==='login'||route==='renew')return await auth.login(req,res,route==='renew')
        if(route==='required')return res.end('{"login":true}')
        if(route==='callback')return await auth.callback(req,res,url)
        if(route==='complete'){
          auth.subject(req)
          return completePage(req,res)
        }
      }
      ensure((route==='v1'||(fleet&&route==='agent')||(pairs&&['pair','primary'].includes(route)))&&req.method==='POST',404,'missing')
      const client=req.headers['x-islet-client']
      ensure(!req.headers.origin&&(client==='desktop'||(route==='agent'&&client==='agent')||(route==='pair'&&client==='android'))&&req.headers['content-type']==='application/json',403,'forbidden')
      const subject=route==='v1'?auth.subject(req):null
      const chunks=[]
      let size=0
      for await(const chunk of req){size+=chunk.length;ensure(size<=4096,413,'invalid');chunks.push(chunk)}
      let command
      try{command=JSON.parse(Buffer.concat(chunks))}catch{}
      ensure(command&&typeof command==='object')
      if(route==='v1')ensure(auth.subject(req)===subject,401,'login')
      if(route==='agent'&&pairs&&['pairStart','pairPoll'].includes(command.op))
        return res.end(JSON.stringify(await pairs.agent(command,req.headers['x-real-ip']||req.socket.remoteAddress)))
      if(route==='agent'&&command.op==='update'){
        ensure(['manifest','signature','archive'].includes(command.part))
        await fleet(null,command)
        const file=await open(releaseDir+'/'+command.part,'r').catch(()=>null)
        ensure(file,404,'missing')
        res.setHeader('content-type','application/octet-stream')
        const stream=file.createReadStream()
        res.once('close',()=>stream.destroy())
        stream.on('error',()=>res.destroy()).pipe(res)
        return
      }
      if(route==="agent"||(route==="v1"&&command.action==="fleet")){
        ensure(fleet,404,"unsupported")
        return res.end(JSON.stringify(await fleet(subject,command,()=>auth.consumeStep(req))))
      }
      if(route==="v1"&&command.action==="backup"){
        ensure(backup,404,"unsupported")
        return res.end(JSON.stringify(await backup(subject,command,()=>auth.consumeStep(req))))
      }
      if(route==='primary'){
        const result=await pairs.device(command)
        if(command.action==='primaryStatus')result.rotation=rotation()
        return res.end(JSON.stringify(result))
      }
      if(route==='pair'&&command.action==='directory')
        return res.end(JSON.stringify(await pairs.directory(command)))
      if(route==='v1'&&command.action==='directory'){
        ensure(fleet?.directory,404,'unsupported')
        return res.end(JSON.stringify(await fleet.directory(subject,command.id)))
      }
      if(route==='pair')return res.end(JSON.stringify(pairs.guest(command,req.headers['x-real-ip']||req.socket.remoteAddress)))
      if(pairs&&['primaryStatus','setPrimary','unsetPrimary','issue','pending','cancel','approve','reject'].includes(command.action)){
        return res.end(JSON.stringify(await pairs.handle(subject,command,()=>auth.consumeStep(req))))
      }
      if(route==='v1'&&command.action==='events'){
        ensure(fleet?.audit,404,'unsupported')
        return res.end(JSON.stringify(await fleet.audit.list(subject,command)))
      }
      if(pairs&&['rename','note','expire','delete','lost'].includes(command.action)){
        const task=()=>pairs.mutate(subject,command,lost=>{
          ensure(auth.subject(req)===subject,401,'login')
          if(lost)auth.consumeStep(req)
        },revoke=>manage(subject,command,()=>{
          const pending=revoke()
          if(command.action==='lost')auth.revoke(subject,req)
          return pending
        }))
        const result=fleet?.audit?await fleet.audit.track(subject,'device',command.action,command,task):await task()
        return res.end(JSON.stringify(result))
      }
      if(site&&command.action==='enroll'){
        const {devices}=await manage(subject,{action:'list'})
        return res.end(JSON.stringify(site.enroll(command.fingerprint,command.id,devices)))
      }
      if(command.action==='logout'){auth.clear(req,res);return res.end('{"ok":true}')}
      const result=await manage(subject,command)
      if(pairs&&command.action==='list'){
        result.primaryId=pairs.primaryId(subject)
        result.primaryRequired=pairs.locked(subject)
        result.recovery=!!fleet?.audit
      }
      res.end(JSON.stringify(result))
    }catch(e){
      const known=e instanceof Failure
      res.statusCode=known?e.status:502
      res.end(JSON.stringify({error:known?e.message:'service'}))
    }
  })
}

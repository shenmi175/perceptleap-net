import {createServer} from 'node:http'
import {Failure,ensure} from './inventory.mjs'
import {prefix} from './session.mjs'

export function api(origin,auth,manage){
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
        if(route==='health')return res.end('{"ok":true}')
        if(route==='login'||route==='renew')return await auth.login(req,res,route==='renew')
        if(route==='required')return res.end('{"login":true}')
        if(route==='callback')return await auth.callback(req,res,url)
        if(route==='complete'){
          auth.subject(req)
          res.setHeader('content-type','text/plain; charset=utf-8')
          return res.end('设备管理已授权，可以关闭此窗口。')
        }
      }
      ensure(route==='v1'&&req.method==='POST',404,'missing')
      ensure(!req.headers.origin&&req.headers['x-islet-client']==='desktop'&&req.headers['content-type']==='application/json',403,'forbidden')
      const subject=auth.subject(req)
      const chunks=[]
      let size=0
      for await(const chunk of req){size+=chunk.length;ensure(size<=4096,413,'invalid');chunks.push(chunk)}
      let command
      try{command=JSON.parse(Buffer.concat(chunks))}catch{}
      ensure(command&&typeof command==='object')
      if(command.action==='logout'){auth.clear(req,res);return res.end('{"ok":true}')}
      res.end(JSON.stringify(await manage(subject,command)))
    }catch(e){
      const known=e instanceof Failure
      res.statusCode=known?e.status:502
      res.end(JSON.stringify({error:known?e.message:'service'}))
    }
  })
}

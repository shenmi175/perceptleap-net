const https=require('node:https')
const {addAbortListener}=require('node:events')
const directAgent=new https.Agent({keepAlive:true})
// This code is for callers. Diagnostic prose is never part of retry policy.
const unexpectedURL=()=>Object.assign(Error('Unexpected update URL'),{code:'ISLET_UPDATE_URL'})
const transient=new Set(['ECONNRESET','ECONNREFUSED','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','EPIPE','EAI_AGAIN','ENOTFOUND','ERR_STREAM_PREMATURE_CLOSE'])

function nodeGet(agent){
  return (url,signal)=>new Promise((resolve,reject)=>{
    const req=https.get(url,{signal,agent},resolve)
    req.on('error',reject)
    req.setTimeout(20000,()=>req.destroy(Object.assign(Error('Network timeout'),{code:'ETIMEDOUT'})))
  })
}

async function proxyRoute(url,signal){
  const env=process.env
  const address=env.https_proxy||env.HTTPS_PROXY||env.http_proxy||env.HTTP_PROXY||env.all_proxy||env.ALL_PROXY
  if(address&&/^https?:\/\//i.test(address)){
    const agent=new https.Agent({proxyEnv:{HTTPS_PROXY:address,NO_PROXY:env.no_proxy||env.NO_PROXY||''}})
    return nodeGet(agent)
  }
  if(!process.versions.electron||process.type!=='browser')return null
  const session=require('electron').session.fromPartition('isletlink-updates',{cache:false})
  const rule=await new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const abort=addAbortListener(signal,()=>reject(signal.reason))
    session.resolveProxy(url).then(resolve,reject).finally(()=>abort[Symbol.dispose]())
  })
  signal.throwIfAborted()
  if(!/^(PROXY|HTTPS|SOCKS[45]?) /i.test(rule))return null
  return (target,signal,trusted)=>new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const req=require('electron').net.request({url:target,session,credentials:'omit',redirect:'manual'})
    const abort=addAbortListener(signal,()=>{reject(signal.reason);req.abort()})
    req.once('close',()=>abort[Symbol.dispose]())
    req.once('error',reject)
    let redirects=0
    req.on('redirect',(_status,_method,next)=>{
      try{if(++redirects<=4&&trusted(next))return req.followRedirect()}catch{}
      reject(unexpectedURL())
      req.abort()
    })
    req.once('response',resolve)
    req.end()
  })
}

async function request(url,signal,get,trusted){
  for(let hop=0;hop<=4;hop++){
    if(!trusted(url))throw unexpectedURL()
    const res=await get(url,signal,trusted)
    if(res.statusCode===200)return res
    res.destroy()
    if([502,503,504].includes(res.statusCode))throw Object.assign(Error('Gateway error'),{code:'ETIMEDOUT'})
    if(![301,302,303,307,308].includes(res.statusCode)||!res.headers.location)throw Error('Release unavailable')
    url=new URL(res.headers.location,url).href
  }
  throw unexpectedURL()
}

// A fresh request and a fresh output file per attempt. Never reuse a partial response.
async function withFallback(url,signal,trusted,consume,{direct=nodeGet(directAgent),proxy=proxyRoute,timeout=6000,onRoute=()=>{}}={}){
  if(!trusted(url))throw unexpectedURL()
  async function attempt(useProxy){
    signal.throwIfAborted()
    onRoute(useProxy?'proxy':'direct')
    const controller=new AbortController()
    const abort=addAbortListener(signal,()=>controller.abort(signal.reason))
    const timer=setTimeout(()=>controller.abort(),useProxy?18000:timeout)
    try{
      const get=useProxy?await proxy(url,controller.signal):direct
      if(!get)throw Error('Proxy unavailable')
      const res=await request(url,controller.signal,get,trusted)
      clearTimeout(timer)
      try{return await consume(res)}
      finally{if(!res.destroyed)res.destroy()}
    }catch(error){
      if(controller.signal.aborted&&!signal.aborted)throw Object.assign(Error('Network timeout'),{code:'ETIMEDOUT'})
      throw error
    }finally{
      clearTimeout(timer)
      abort[Symbol.dispose]()
    }
  }
  try{return await attempt(false)}
  catch(error){
    if(signal.aborted||!transient.has(error.code))throw error
    return attempt(true)
  }
}
module.exports={withFallback,proxyRoute}

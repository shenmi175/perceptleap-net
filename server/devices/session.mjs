import * as oidc from 'openid-client'
import {randomBytes} from 'node:crypto'
import {ensure} from './inventory.mjs'

export const prefix='/_islet/devices/'
const token=()=>randomBytes(32).toString('hex')
const cookie=(name,value,age)=>'__Host-islet-'+name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax'+(age==null?'':'; Max-Age='+age)
function read(req,name){
  const start='__Host-islet-'+name+'='
  return req.headers.cookie?.split(/;\s*/).find(v=>v.startsWith(start))?.slice(start.length)
}

export function sessions({origin,issuer,clientId,secret,group,cutoff=()=>0},discover=oidc.discovery){
  const callback=origin+prefix+'callback'
  const pending=new Map(),active=new Map()
  function prune(map){
    for(const [k,v] of map)if(v.until<=Date.now())map.delete(k)
    ensure(map.size<4096,503,'busy')
  }
  let cached
  async function config(){
    if(cached)return cached
    const cfg=await discover(new URL(issuer),clientId,{client_secret:secret,id_token_signed_response_alg:'RS256'},oidc.ClientSecretBasic(secret))
    oidc.enableNonRepudiationChecks(cfg)
    cached=cfg
    return cfg
  }
  return {
    async login(req,res,silent=false,step=false){
      prune(pending)
      const cfg=await config()
      const state=oidc.randomState(),nonce=oidc.randomNonce(),verifier=oidc.randomPKCECodeVerifier()
      const location=oidc.buildAuthorizationUrl(cfg,{...(step?{prompt:'login',max_age:'0'}:silent?{prompt:'none'}:{}),scope:'openid profile',redirect_uri:callback,state,nonce,
        code_challenge_method:'S256',code_challenge:await oidc.calculatePKCECodeChallenge(verifier)})
      const id=token()
      pending.set(id,{step,started:Math.floor(Date.now()/1000),silent,state,nonce,verifier,until:Date.now()+300000})
      res.writeHead(302,{location:String(location),'set-cookie':cookie('flow',id,300)})
      res.end()
    },
    async callback(req,res,url){
      const id=read(req,'flow'),auth=pending.get(id)
      pending.delete(id)
      ensure(auth&&auth.until>Date.now(),401,'login')
      if(auth.silent&&url.searchParams.has('error')){
        const q=url.searchParams
        ensure(q.getAll('state').length===1&&q.get('state')===auth.state&&!q.has('code')&&
          ['login_required','interaction_required','consent_required'].includes(q.get('error')),401,'login')
        res.writeHead(303,{location:prefix+'required','set-cookie':cookie('flow','',0)})
        return res.end()
      }
      const result=await oidc.authorizationCodeGrant(await config(),url,{
        pkceCodeVerifier:auth.verifier,expectedState:auth.state,expectedNonce:auth.nonce,idTokenExpected:true
      })
      const claims=result.claims()
      ensure(claims?.iss===issuer&&typeof claims.sub==='string'&&/^[^\s/]+$/.test(claims.sub)&&
        Array.isArray(claims.groups)&&claims.groups.includes(group),403,'forbidden')
      if(auth.step)ensure(Number.isInteger(claims.auth_time)&&claims.auth_time>=auth.started&&claims.auth_time<=Math.floor(Date.now()/1000)+5,403,'reauth')
      const subject=issuer.replace(/\/$/,'')+'/'+claims.sub
      const boundary=cutoff(subject)
      // A browser flow started before a loss, including a silent renewal
      // with an old identity cookie, must not create a replacement session.
      if(boundary&&!(auth.started>=boundary&&Number.isInteger(claims.auth_time)&&claims.auth_time>=boundary)){
        ensure(!auth.step,403,'reauth')
        if(!auth.silent)return this.login(req,res,false,true)
        res.writeHead(303,{location:prefix+'required','set-cookie':cookie('flow','',0)})
        return res.end()
      }
      prune(active)
      const sid=token(),ttl=Math.min(1800,claims.exp-Math.ceil(Date.now()/1000))
      ensure(ttl>0,401,'login')
      active.delete(read(req,'session'))
      active.set(sid,{stepUntil:auth.step?Date.now()+60000:0,subject,until:Date.now()+ttl*1000})
      res.writeHead(303,{location:prefix+'complete','set-cookie':[cookie('session',sid),cookie('flow','',0)]})
      res.end()
    },
    consumeStep(req){
      const entry=active.get(read(req,'session'))
      ensure(entry&&entry.until>Date.now()&&entry.stepUntil>Date.now(),403,'reauth')
      entry.stepUntil=0
    },
    subject(req){
      const entry=active.get(read(req,'session'))
      ensure(entry&&entry.until>Date.now(),401,'login')
      return entry.subject
    },
    revoke(subject,req){
      const keep=read(req,'session')
      for(const [sid,record] of active)if(record.subject===subject&&sid!==keep)active.delete(sid)
    },
    clear(req,res){active.delete(read(req,'session'));res?.setHeader('set-cookie',cookie('session','',0))}
  }
}

import {fleet} from './fleet.mjs'
import {backups} from './backup.mjs'
import {pairing} from './pairing.mjs'
import {discovery} from './discovery.mjs'
import {readFileSync} from 'node:fs'
import {headscale,inventory} from './inventory.mjs'
import {sessions} from './session.mjs'
import {api} from './http.mjs'

process.umask(0o077)
const secret=name=>readFileSync('/run/secrets/'+name,'utf8').trim()
const {ORIGIN:origin,ISSUER:issuer}=process.env
if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||!issuer?.startsWith('https://'))throw Error('Invalid site')
const auth=sessions({origin,issuer,secret:secret('oidc'),clientId:'perceptleap-net',group:'net-users',cutoff:sub=>pairs.cutoff(sub)})
// Rotation replaces the file atomically within the mounted directory.
const controller=(...args)=>headscale('http://headscale:8080',secret('headscale'))(...args)
function rotation(){
  try{
    const {state,checkedAt,expiresAt}=JSON.parse(secret('rotation.json'))
    return {state,checkedAt,expiresAt}
  }catch{return null}
}
const servers=fleet(controller,'/data/devices.db',secret)
const pairs=pairing(controller,'/data/pairing.db',origin,Date.now,servers)
const manage=inventory(controller,'/data/devices.db',servers.release)
const site=discovery(origin,issuer,'/data')
console.info('IsletLink SHA256 '+site.fingerprint)
const http=api(origin,auth,manage,site,pairs,rotation,backups(secret),servers).listen(8080,'0.0.0.0')

// Drain in-flight controller writes before taking a stopped database copy.
// If a dependency stalls, durable intent is reconciled on the next start.
function drain(){
  http.close()
  setTimeout(()=>process.exit(1),30000).unref()
}
process.once('SIGTERM',drain)
process.once('SIGINT',drain)

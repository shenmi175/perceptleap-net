import {readFileSync} from 'node:fs'
import {headscale,inventory} from './inventory.mjs'
import {sessions} from './session.mjs'
import {api} from './http.mjs'

process.umask(0o077)
const secret=name=>readFileSync('/run/secrets/'+name,'utf8').trim()
const {ORIGIN:origin,ISSUER:issuer}=process.env
if(!origin?.startsWith('https://')||new URL(origin).origin!==origin||!issuer?.startsWith('https://'))throw Error('Invalid site')
const auth=sessions({origin,issuer,secret:secret('oidc'),clientId:'perceptleap-net',group:'net-users'})
const manage=inventory(headscale('http://headscale:8080',secret('headscale')),'/data/devices.db')
api(origin,auth,manage).listen(8080,'0.0.0.0')

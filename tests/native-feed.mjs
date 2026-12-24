import {createServer} from 'node:https'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {api} from '../server/devices/http.mjs'
import {fleet} from '../server/devices/fleet.mjs'
const nodes=[]
let policy={acls:[]}
const f=fleet(async(path,method,body)=>{
 if(path==='policy'&&method==='PUT')policy=JSON.parse(body.policy)
 if(path==='preauthkey')return {preAuthKey:{key:'disposable'}}
 return {nodes,policy:JSON.stringify(policy)}
},':memory:',()=>hash('owner'))
function hash(s){return createHash('sha256').update(s).digest('hex')}
const name='fixture',code='d'.repeat(48)
await f.authorizePair('owner',{name,ticket:hash(code),routes:'',until:Date.now()+30000})
const {token}=await f(null,{op:'claim',code,name,routes:''})
nodes.push({name,tags:['tag:islet-server-fixture'],id:2,online:true})
await f(null,{op:'report',kind:'native',name,id:'2',token,health:[]})
const dir=process.argv[2]
const server=createServer({cert:readFileSync(dir+'/cert'),key:readFileSync(dir+'/tls')})
server.listen(0,'127.0.0.1',()=>{
 const url='https://127.0.0.1:'+server.address().port
 const app=api(url,null,null,null,null,null,null,f,dir)
 server.on('request',app.listeners('request')[0])
 console.log(JSON.stringify({url,token,name}))
})

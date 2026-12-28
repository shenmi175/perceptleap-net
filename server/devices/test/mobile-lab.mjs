// Fixture for the optional Go/Node round trip, inside tests/pair-lab.sh only.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {discovery} from '../discovery.mjs'
import {api} from '../http.mjs'

export async function androidClient(origin,pairs,id){
 const site=discovery(origin,'https://identity.lab.test','/tmp')
 site.enroll(site.fingerprint,id,[{id,online:true}])
 const server=api(origin,null,null,site,pairs)
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const child=spawn('/bridge.test',['-test.run=^TestMobileDirectoryAPI$','-test.timeout=75s'],{
   env:{ISLET_MOBILE_TEST_PORT:String(server.address().port),ISLET_MOBILE_TEST_PIN:site.fingerprint},
   stdio:['pipe','pipe','inherit']
 })
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
 const done=once(child,'close')
 return {
  async call(op,args={}){
   child.stdin.write(JSON.stringify({op,...args})+'\n')
   const {value}=await lines.next()
   if(!value?.startsWith('{'))throw Error('Android bridge did not return a valid response')
   return JSON.parse(value)
  },
  async close(){
   child.stdin.end()
   const [status]=await done
   server.close()
   if(status!==0)throw Error('Android bridge test failed')
  }
 }
}

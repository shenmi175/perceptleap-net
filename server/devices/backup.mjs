import {createHash} from 'node:crypto'
import {connect} from 'node:net'
import {ensure} from './inventory.mjs'

export function backups(secret,send=bridge){
  return async(subject,cmd,step)=>{
    let owner
    try{owner=secret('backup-admin')}catch{ensure(false,404,'unsupported')}
    ensure(createHash('sha256').update(subject).digest('hex')===owner,403,'backupAdmin')
    ensure(['status','manual','check','export','save'].includes(cmd.op))
    if(!['status','check'].includes(cmd.op))step()
    const result=await send(cmd)
    ensure(result.ok,409,result.error==='stale'?'stale':'backupFailed')
    return result
  }
}
function bridge(cmd){
  return new Promise((resolve,reject)=>{
    const socket=connect('/bridge/backup.sock')
    socket.setTimeout(20000,()=>socket.destroy(Error('timeout')))
    socket.on('error',reject)
    socket.on('connect',()=>socket.write(JSON.stringify(cmd)+'\n'))
    let data=''
    socket.setEncoding('utf8')
    socket.on('data',part=>{
      data+=part
      if(data.length>24*1048576)socket.destroy(Error('size'))
    })
    socket.on('end',()=>{try{resolve(JSON.parse(data))}catch(e){reject(e)}})
  })
}

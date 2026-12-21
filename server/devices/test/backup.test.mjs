import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {backups} from '../backup.mjs'

test('backup requires pinned admin and fresh verification on every sensitive action',async()=>{
 const owner=createHash('sha256').update('admin').digest('hex')
 let calls=0
 const run=backups(()=>owner,async()=>({ok:true,count:++calls}))
 await assert.rejects(run('user',{op:'status'}),/backupAdmin/)
 await assert.rejects(run('admin',{op:'restore'}),/invalid/)
 for(const op of ['save','manual','export']){
   await assert.rejects(run('admin',{op},()=>{throw Error('reauth')}),/reauth/)
 }
 assert.equal(calls,0)
 assert.equal((await run('admin',{op:'status'})).count,1)
 assert.equal((await run('admin',{op:'manual'},()=>{})).count,2)
})

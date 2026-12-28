#!/bin/bash
# Offline upgrade of two synthetic SQLite files. Never mount a live site.
set -euo pipefail
cd "$(dirname "$0")/.."
previous=${ISLET_PREVIOUS_REF:-a43ef2c878aaea21a1a363f7dddf84b1a0f505d2}
[[ $previous =~ ^[0-9a-f]{40}$ ]]
test -s server/devices/node_modules/openid-client/package.json
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git archive "$previous" -- server/devices | tar -x -C "$work"
mkdir "$work/secrets"
for name in oidc headscale; do printf 'fixture' > "$work/secrets/$name"; done
# No network, published port, secrets, or host-writable mounts.
docker run --rm -i --network none --read-only --pull=never --user 65432:65432 \
 --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /data:rw,noexec,uid=65432,gid=65432,mode=0700 \
 -e ISSUER=https://auth.example.org/application/o/perceptleap-net/ -e ORIGIN=https://net.example.org \
 -v "$work/secrets:/run/secrets:ro" -v "$work/server/devices:/old:ro" \
 -v "$PWD/server/devices/node_modules:/node_modules:ro" -v "$PWD/server/devices:/new:ro" \
 node:22.17.0-alpine3.22 node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {randomBytes} from 'node:crypto'
let old
for (const stage of ['old','new','new','old','new']){
 const child=spawn('node',[stage+'/main.mjs'],{cwd:'/',stdio:['ignore','ignore','inherit']})
 const exited=once(child,'exit')
 const url='http://127.0.0.1:8080/_islet/devices/'
 let ready=false
 for(let i=0;i<100;i++){
   if(child.exitCode!==null)throw Error('Unexpected exit at '+stage)
   try{if((await (await fetch(url+'health')).json()).ok){ready=true;break}}catch{}
   await delay(100)
 }
 assert(ready)
 const nonce=randomBytes(32).toString('hex')
 const reply=await (await fetch(url+'discovery?nonce='+nonce)).json()
 const doc=JSON.parse(reply.payload)
 assert.equal(doc.nonce,nonce)
 if(stage==='new')assert.equal(doc.capabilities.directory,1)
 const res=await fetch(url+'v1',{method:'POST',headers:{'Content-Type':'application/json','X-Islet-Client':'desktop'},body:JSON.stringify({action:'events',scope:'site'})})
 assert.equal(res.status,401)
 child.kill('SIGTERM')
 const [code,signal]=await exited
 assert(stage==='new'?code===0:signal==='SIGTERM'||code===0)
 const db=new DatabaseSync('/data/devices.db'), p=new DatabaseSync('/data/pairing.db')
 if(!old){
   db.exec("INSERT INTO notes VALUES('fixture','kept'); INSERT INTO device_groups VALUES('g','demo','[\"2\"]'); INSERT INTO servers(name,node,agent,routes,native,note) VALUES('work','5','test-agent','',1,'keep')")
   p.exec("INSERT INTO masters VALUES('fixture','1','device','public','123456789')")
 }
 const state=[reply.key,db.prepare('SELECT * FROM notes').all(),db.prepare('SELECT * FROM servers').all(),
   db.prepare('SELECT * FROM device_groups').all(),p.prepare('SELECT * FROM masters').all()]
 if(!old)old=state
 assert.deepEqual(state,old)
 if(stage==='new'){
   for(const table of ['services','peer_state','retiring','policy_pending','security_events'])assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table).get().n,0)
   for(const table of ['recovery','readers'])assert.equal(p.prepare('SELECT COUNT(*) n FROM '+table).get().n,0)
 }
 for(const conn of [db,p]){assert.equal(conn.prepare('PRAGMA quick_check').get().quick_check,'ok');conn.close()}
 console.log(stage,'ready, original data and site public key intact, stopped')
}
console.log('MIGRATION_OK')
JS

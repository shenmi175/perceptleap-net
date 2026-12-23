// Only the generic installer URL is requested. Private settings stay in the local command.
const installer='https://github.com/shenmi175/perceptleap-net/releases/download/agent-v0.4.1/install-agent.sh'
const sha256='dc8ece76840062b32ce0b35f59351ba235c66b10636530403fc9b1a32ba9ab8e'
function commands(origin,name,network,routes){
 if(![origin,name,network,routes].every(s=>typeof s==='string')||
   !/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/.test(origin)||!/^\w[\w-]*$/.test(name)||
   !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(network)||!/^[a-z0-9=:,-]*$/.test(routes))throw Error('Invalid server settings')
 const args=[origin,name,network,routes].filter(Boolean).join(' ')
 const online=[
  'set -eu','f=$(mktemp)','trap "rm -f -- \\"$f\\"" EXIT',
  'curl -q -fsSL --proto =https --proto-redir =https --retry 2 --connect-timeout 15 --max-time 60 '+installer+' -o "$f"',
  'echo "'+sha256+'  $f" | sha256sum -c -','bash "$f" '+args
 ]
 return {online:"bash -c '"+online.join('; ')+"'",offline:'./serverctl deploy '+args,
  compose:'./serverctl prepare '+args+' && docker compose --env-file .env -f compose.server.yaml config'}
}
module.exports={commands,sha256}

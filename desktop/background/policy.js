const {execFile}=require('node:child_process')
const defaults={silentStart:true,autoRecover:true,smart:false,targets:'pins',interval:'auto',
  history:false,retention:'24',autoDNS:false,batterySaver:true,meteredSaver:true,
  autoCheck:false,autoDownload:false,scheduledInstall:false,installHour:'03'}
const choices={targets:['pins','all'],interval:['auto','60','300','900'],retention:['6','24','72'],
  installHour:Array.from({length:24},(_,i)=>String(i).padStart(2,'0'))}
function valid(key,value){
 return Object.hasOwn(choices,key)?choices[key].includes(value):typeof value==='boolean'
}
// Unknown cost is never permission to download a large installer automatically.
async function cost(platform=process.platform,run=require('node:util').promisify(execFile)){
 try{
   const windows=platform==='win32'
   const exe=windows?require('node:path').join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'):'/usr/bin/nmcli'
   const args=windows?['-NoProfile','-NonInteractive','-Command',
     '[Windows.Networking.Connectivity.NetworkInformation,Windows.Networking.Connectivity,ContentType=WindowsRuntime]::GetInternetConnectionProfile().GetConnectionCost().NetworkCostType.ToString()']:
     ['-t','-f','GENERAL.STATE,GENERAL.METERED','device','show']
   const {stdout}=await run(exe,args,{windowsHide:true,timeout:4000,env:{...process.env,LC_ALL:'C'}})
   if(windows)return ({Unrestricted:'free',Fixed:'metered',Variable:'metered'})[stdout.trim()]||'unknown'
   const values=stdout.split('GENERAL.STATE:').filter(v=>/^100\b/.test(v)).map(v=>v.match(/GENERAL.METERED:(yes|no)\b/i)?.[1]?.toLowerCase())
   if(values.includes('yes'))return 'metered'
   if(values.length&&values.every(v=>v==='no'))return 'free'
 }catch{}
 return 'unknown'
}
function interval(p,context,n,slow){
 const pin=context.pins.includes(n.nodeId)
 if(!p.smart||(!pin&&p.targets!=='all')||!n.online||!n.ip||!n.nodeId)return Infinity
 const normal=p.interval==='auto'?(pin?60:300):Number(p.interval)
 if(slow)return Math.max(300,normal*3)*1000
 if(context.visible&&context.detail===n.nodeId)return 10000
 if(context.visible&&context.overview===n.nodeId)return 15000
 return normal*1000
}
module.exports={defaults,valid,interval,cost}

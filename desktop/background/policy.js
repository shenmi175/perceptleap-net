const defaults={silentStart:true,autoRecover:true,smart:false,targets:'pins',interval:'auto',
  history:false,retention:'24',autoDNS:false,batterySaver:true,meteredSaver:true,
  autoCheck:false,autoDownload:false,scheduledInstall:false,installHour:'03'}
const choices={targets:['pins','all'],interval:['auto','60','300','900'],retention:['6','24','72'],
  installHour:Array.from({length:24},(_,i)=>String(i).padStart(2,'0'))}
function valid(key,value){
 return Object.hasOwn(choices,key)?choices[key].includes(value):typeof value==='boolean'
}
module.exports={defaults,valid}

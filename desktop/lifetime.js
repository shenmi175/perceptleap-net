var L=typeof module==='undefined'?globalThis.L:require('./i18n')
// This module runs in both the network adapter and the sandboxed settings page.
const lifetime=(()=>{
 const day=86400000
 function deadline(value,now=Date.now()){
   const at=typeof value==='number'?value:Date.parse(value)
   if(!Number.isFinite(at)||at<=0)return null
   const left=at-now
   const text=left<=0?L('expiry.expired'):left>=day?L('expiry.days',{count:Math.floor(left/day)}):
     left>=3600000?L('expiry.hours',{count:Math.floor(left/3600000)}):
     left>=60000?L('expiry.minutes',{count:Math.floor(left/60000)}):L('expiry.soon')
   return {at,text,tone:left<=0?'expired':left<=7*day?'soon':'normal'}
 }
 function rotationHealth(r,now=Date.now()){
   if(!r)return L('expiry.unknown')
   if(r.state==='failed')return L('expiry.failed')
   if(!r.checkedAt||now-r.checkedAt*1000>2*day)return L('expiry.stale')
   return L('expiry.auto')
 }
 return {deadline,rotationHealth}
})()
if(typeof module!=='undefined')module.exports=lifetime

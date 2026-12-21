// This module runs in both the network adapter and the sandboxed settings page.
const lifetime=(()=>{
 const day=86400000
 function deadline(value,now=Date.now()){
   const at=typeof value==='number'?value:Date.parse(value)
   if(!Number.isFinite(at)||at<=0)return null
   const left=at-now
   const text=left<=0?'已到期':left>=day?'剩余 '+Math.floor(left/day)+' 天':
     left>=3600000?'剩余 '+Math.floor(left/3600000)+' 小时':
     left>=60000?'剩余 '+Math.floor(left/60000)+' 分钟':'不足 1 分钟'
   return {at,text,tone:left<=0?'expired':left<=7*day?'soon':'normal'}
 }
 function rotationHealth(r,now=Date.now()){
   if(!r)return '未获取轮换状态'
   if(r.state==='failed')return '检查失败，请管理员核实'
   if(!r.checkedAt||now-r.checkedAt*1000>2*day)return '超过 48 小时未更新'
   return '到期前 14 天自动轮换'
 }
 return {deadline,rotationHealth}
})()
if(typeof module!=='undefined')module.exports=lifetime

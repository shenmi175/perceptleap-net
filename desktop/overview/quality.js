// Keep only the selected peer's last five minutes in renderer memory.
function qualityWindow(){
 const points=[]
 function read(now){
   while(points.length&&points[0].time<=now-300000)points.shift()
   let sent=0,received=0,total=0,errors=0
   for(const p of points){
     if(p.error){errors++;continue}
     sent+=p.sent
     received+=p.received
     if(p.received)total+=p.ms*p.received
   }
   return {sent,received,errors,ms:received?total/received:null,loss:sent?Math.round(100*(sent-received)/sent):null}
 }
 function add(result,time,route){
   points.push({...result,time,route})
   if(points.length>30)points.shift()
   return read(time)
 }
 return {points,add,read}
}
if(typeof module!=='undefined')module.exports={qualityWindow}

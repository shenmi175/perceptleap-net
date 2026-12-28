// Local ranking is scoped to one network and one local identity. No URLs or credentials.
const shortcuts=(()=>{
 let key='',list={pins:[],recent:[],order:'online'}
 function sync(){
   const next=data.siteId&&data.self?.nodeId?'devices:'+JSON.stringify([data.siteId,data.self.nodeId]):''
   if(key===next)return
   key=next
   list={pins:[],recent:[],order:'online'}
   try{
     const saved=key&&JSON.parse(localStorage.getItem(key))
     if(Array.isArray(saved?.pins)&&Array.isArray(saved?.recent))list=saved
     else {
       const state=automation.saved()
       if(key&&state.owner===data.self.nodeId&&state.site===data.siteId&&Array.isArray(state.pins))list.pins=state.pins.slice()
     }
   }catch{}
   $('#order').value=list.order==='recent'?'recent':'online'
 }
 function save(){
   if(!key)return
   try{localStorage.setItem(key,JSON.stringify(list))}
   catch{notify(L('devices.pinTemporary'))}
 }
 function sort(){
   if(!key||$('#order').value==='pins')return
   list.order=$('#order').value
   save()
 }
 function touch(n){
   if(!key||!n?.nodeId||data.self?.nodeId===n.nodeId)return
   list.recent=[n.nodeId,...list.recent.filter(id=>id!==n.nodeId)].slice(0,30)
   save()
   if($('#order').value==='recent'&&view==='home')devices()
 }
 const pinned=n=>list.pins.includes(n.nodeId)
 function star(n){
   const b=button('',()=>{
     list.pins=pinned(n)?list.pins.filter(id=>id!==n.nodeId):[n.nodeId,...list.pins]
     save();devices()
     $('#announce').textContent=(pinned(n)?L('devices.pinned'):L('devices.unpinned'))+n.name
   },'pin')
   b.textContent=pinned(n)?'★':'☆'
   b.title=(pinned(n)?L('devices.unpin'):L('devices.pin'))+n.name
   b.setAttribute('aria-label',b.title)
   b.setAttribute('aria-pressed',String(pinned(n)))
   b.disabled=!key||!n.nodeId
   return b
 }
 function rank(a,b){
   const pos=(arr,n)=>arr.includes(n.nodeId)?arr.indexOf(n.nodeId):1e6
   return pos(list.pins,a)-pos(list.pins,b)||($('#order').value==='recent'?pos(list.recent,a)-pos(list.recent,b):0)||
     Number(!!b.online)-Number(!!a.online)
 }
 function activity(n){
   if(n.online)return n.path==='direct'?L('common.direct'):n.path==='relay'?L('common.relay'):n.route||L('devices.unconfirmedPath')
   if(n.online==null||!n.seen||!Number.isFinite(Number(n.seen)))return ''
   const m=Math.max(0,Math.floor((Date.now()-n.seen)/60000))
   if(m>=43200)return L('devices.lastSeen',{date:new Date(n.seen).toLocaleDateString(L.locale)})
   return L('devices.lastSeen',{date:m<1?L('common.justNow'):m<60?L('common.minutesAgo',{count:m}):m<1440?L('common.hoursAgo',{count:Math.floor(m/60)}):L('common.daysAgo',{count:Math.floor(m/1440)})})
 }
 function forget(id){
   list.pins=list.pins.filter(v=>v!==id)
   list.recent=list.recent.filter(v=>v!==id)
   save()
 }
 return {pins:()=>list.pins,forget,sync,sort,touch,pinned,star,rank,activity}
})()

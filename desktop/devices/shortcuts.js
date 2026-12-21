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
   }catch{}
   $('#order').value=list.order==='recent'?'recent':'online'
 }
 function save(){
   if(!key)return
   try{localStorage.setItem(key,JSON.stringify(list))}
   catch{notify('无法保存常用设备，本次仅在当前窗口生效。')}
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
     $('#announce').textContent=(pinned(n)?'已置顶 ':'已取消置顶 ')+n.name
   },'pin')
   b.textContent=pinned(n)?'★':'☆'
   b.title=(pinned(n)?'取消置顶 ':'收藏并置顶 ')+n.name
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
 function service(n){
   if(n.role==='storage')return ['storage','打开共享目录','复制共享路径',445]
   if(n.role==='app')return ['web','打开网页','复制网页地址',443]
   if(!n.role&&/^windows$/i.test(n.os))return ['rdp','远程桌面','复制远程地址',3389]
 }
 function actions(n){
   const info=service(n)
   if(!info||!n.online||n.remote||!n.ip||n.ip.includes(':')||data.stale||!data.self?.online)return []
   const ref={siteId:data.siteId,nodeId:n.nodeId,owner:data.self.nodeId,ip:n.ip,kind:info[0]}
   async function run(copy){
     const r=await network.call('deviceAccess',{...ref,copy}).catch(()=>({error:'无法访问，请刷新设备。'}))
     if(r.ok){touch(n);notify(copy?'已复制地址':'已请求系统打开')}
     else if(r.error)notify(r.error)
   }
   return [[info[1],()=>run(false)],[info[2],()=>run(true)]]
 }
 function activity(n){
   if(n.online)return n.path==='direct'?'直连':n.path==='relay'?'中继':''
   if(n.online==null||!n.seen||!Number.isFinite(Number(n.seen)))return ''
   const m=Math.max(0,Math.floor((Date.now()-n.seen)/60000))
   if(m>=43200)return "最后在线 "+new Date(n.seen).toLocaleDateString()
   return "最后在线 "+(m<1?'刚刚':m<60?m+' 分钟前':m<1440?Math.floor(m/60)+' 小时前':Math.floor(m/1440)+' 天前')
 }
 return {sync,sort,touch,pinned,star,rank,actions,service,activity}
})()

const $=id=>document.getElementById(id)
let state={},timer
function feedback(label){
 clearTimeout(timer);$('message').textContent=label
 timer=setTimeout(()=>{$('message').textContent=state.self?L('tray.copyIp'):''},1600)
}
async function run(op,n){
 const {site,owner,state:mode}=state
 const ok=await mini.run(op,{site,owner,state:mode,id:n?.id,ip:n?.ip}).catch(()=>false)
 if(!ok)feedback(L('tray.changed'))
 else if(op==='copy')feedback(L('tray.copied'))
}
function row(n,self=false){
 const b=document.createElement('button')
 b.className='node';b.dataset.id=n.id;b.disabled=!n.ip
 const name=document.createElement('strong'),ip=document.createElement('span')
 name.textContent=self?L('tray.self',{name:n.name}):n.name
 ip.textContent=n.ip||L('tray.assigning')
 const flag=n.online==null?L('common.unknown'):n.online?L('common.online'):L('common.offline')
 b.dataset.online=n.online==null?'unknown':n.online?'online':'offline'
 b.title=L('tray.copyHint',{device:n.name+' · '+flag})
 b.setAttribute('aria-label',b.title+' '+ip.textContent)
 b.append(name,ip);b.onclick=()=>run('copy',n)
 return b
}
function list(){
 const q=$('query').value.trim().toLowerCase()
 const rows=state.rows.filter(n=>(n.name+' '+n.ip).toLowerCase().includes(q))
 const box=$('rows'),id=document.activeElement.dataset.id
 box.replaceChildren(...rows.map(n=>row(n)))
 if(!rows.length)box.textContent=!state.self?L('tray.connectFirst'):q?L('tray.empty'):L('network.empty')
 if(id)Array.from(box.children).find(b=>b.dataset.id===id)?.focus({preventScroll:true})
}
mini.language(locale=>{
 L.use(locale)
 if(state.rows)paint()
})
mini.receive(s=>{
 if(state.owner!==s.owner||state.site!==s.site||!document.hasFocus())$('query').value=''
 state=s
 paint()
})
function paint(){
 const s=state
 $('connection').textContent=s.label
 $('switch').textContent=s.state==='Running'?L('tray.disconnect'):s.state==='NeedsLogin'?L('tray.signIn'):L('common.connect')
 $('switch').disabled=!['Stopped','Running','NeedsLogin'].includes(s.state)
 $('self').replaceChildren(...(s.self?[row(s.self,true)]:[]))
 $('query').disabled=!s.self
 $('message').textContent=s.self?L('tray.copyIp'):''
 list()
}
for(const op of ['switch','home','overview'])$(op).onclick=()=>run(op)
$('query').oninput=list
document.onkeydown=e=>{
 if(e.isComposing)return
 if(e.key==='Escape')run('close')
 if(e.ctrlKey&&e.code==='KeyK')run('commands')
 if(!['ArrowDown','ArrowUp'].includes(e.key))return
 const items=[$('query'),...$('rows').querySelectorAll('button')]
 e.preventDefault()
 items[Math.max(0,Math.min(items.length-1,items.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)))].focus()
}

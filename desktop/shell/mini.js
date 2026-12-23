const $=id=>document.getElementById(id)
let state={},timer
function feedback(label){
 clearTimeout(timer);$('message').textContent=label
 timer=setTimeout(()=>{$('message').textContent=state.self?'点击复制 IP':''},1600)
}
async function run(op,n){
 const {site,owner,state:mode}=state
 const ok=await mini.run(op,{site,owner,state:mode,id:n?.id,ip:n?.ip}).catch(()=>false)
 if(!ok)feedback('状态已变化，请重试')
 else if(op==='copy')feedback('已复制 IP')
}
function row(n,self=false){
 const b=document.createElement('button')
 b.className='node';b.dataset.id=n.id;b.disabled=!n.ip
 const name=document.createElement('strong'),ip=document.createElement('span')
 name.textContent=self?'本机 · '+n.name:n.name
 ip.textContent=n.ip||'分配中'
 const flag=n.online==null?'未知':n.online?'在线':'离线'
 b.dataset.online=flag
 b.title=n.name+' · '+flag+' · 复制 IP'
 b.setAttribute('aria-label',b.title+' '+ip.textContent)
 b.append(name,ip);b.onclick=()=>run('copy',n)
 return b
}
function list(){
 const q=$('query').value.trim().toLowerCase()
 const rows=state.rows.filter(n=>(n.name+' '+n.ip).toLowerCase().includes(q))
 const box=$('rows'),id=document.activeElement.dataset.id
 box.replaceChildren(...rows.map(n=>row(n)))
 if(!rows.length)box.textContent=!state.self?'连接后可查看设备':q?'没有匹配的设备':'还没有其他设备'
 if(id)Array.from(box.children).find(b=>b.dataset.id===id)?.focus({preventScroll:true})
}
mini.receive(s=>{
 if(state.owner!==s.owner||state.site!==s.site||!document.hasFocus())$('query').value=''
 state=s
 $('connection').textContent=s.label
 $('switch').textContent=s.state==='Running'?'断开':s.state==='NeedsLogin'?'登录':'连接'
 $('switch').disabled=!['Stopped','Running','NeedsLogin'].includes(s.state)
 $('self').replaceChildren(...(s.self?[row(s.self,true)]:[]))
 $('query').disabled=!s.self
 $('message').textContent=s.self?'点击复制 IP':''
 list()
})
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

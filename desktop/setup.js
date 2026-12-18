const setup=document.querySelector('#setup')
setup.onsubmit=async e=>{
 e.preventDefault()
 await configure(document.querySelector('#code').value.trim())
}
document.querySelector('#file').onclick=()=>configure(null)
async function configure(value){
 const status=setup.querySelector('[role=status]')
 status.textContent=''
 const buttons=[...setup.querySelectorAll('button')]
 buttons.forEach(b=>b.disabled=true)
 try{
   const r=await network.call('configure',value)
   status.textContent=r?.error||''
 }finally{buttons.forEach(b=>b.disabled=false)}
}

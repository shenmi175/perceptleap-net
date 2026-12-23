const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('mini',{
 receive:fn=>ipcRenderer.on('mini-state',(_,s)=>fn(s)),
 run:(op,ref)=>ipcRenderer.invoke('mini-action',op,ref)
})

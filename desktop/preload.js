const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('network',{onResume:fn=>ipcRenderer.on('network-resume',()=>fn()),onProgress:fn=>ipcRenderer.on('update-progress',(_,pct)=>fn(pct)),onIdentityClosed:fn=>ipcRenderer.on('identity-closed',()=>fn()),onIdentityError:fn=>ipcRenderer.on('identity-error',()=>fn()),call:(op,value)=>ipcRenderer.invoke('net',op,value)})

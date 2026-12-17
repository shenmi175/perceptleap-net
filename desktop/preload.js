const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('network',{onIdentityClosed:fn=>ipcRenderer.on('identity-closed',()=>fn()),onIdentityError:fn=>ipcRenderer.on('identity-error',()=>fn()),call:(op,value)=>ipcRenderer.invoke('net',op,value)})

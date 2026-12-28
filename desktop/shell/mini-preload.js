const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('isletLocales',ipcRenderer.sendSync('islet-locales'))
contextBridge.exposeInMainWorld('mini',{
 language:fn=>ipcRenderer.on('mini-language',(_,lang)=>fn(lang)),
 receive:fn=>ipcRenderer.on('mini-state',(_,s)=>fn(s)),
 run:(op,ref)=>ipcRenderer.invoke('mini-action',op,ref)
})

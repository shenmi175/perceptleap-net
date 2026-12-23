// A separate Chromium profile does not isolate a packaged application's Agent.
const fs=require('node:fs')
const path=require('node:path')
module.exports=function electronRuntime(file=process.env.ELECTRON){
 if(!file)throw Error('Set ELECTRON to a standalone Electron runtime')
 const exe=fs.realpathSync(file)
 const resources=path.join(path.dirname(exe),'resources')
 if(!/^electron(?:\.exe)?$/i.test(path.basename(exe))||
    !fs.existsSync(path.join(resources,'default_app.asar'))||
    ['app','app.asar'].some(name=>fs.existsSync(path.join(resources,name))))
   throw Error('Refusing packaged Electron. Use the unmodified Electron distribution for tests.')
 return exe
}

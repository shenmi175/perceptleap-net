import { execFileSync } from 'node:child_process'
import { mkdtempSync,readFileSync,writeFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const cache=mkdtempSync(join(tmpdir(),'perceptleap-icons-'))
try{
  const sizes=[16,24,32,48,64,128,256]
  const header=Buffer.alloc(6+16*sizes.length)
  header.writeUInt16LE(1,2)
  header.writeUInt16LE(sizes.length,4)
  let offset=header.length
  const images=sizes.map((size,index)=>{
    const output=join(cache,size+'.png')
    execFileSync('gdk-pixbuf-thumbnailer',['-s',String(size),'desktop/icon.svg',output])
    const png=readFileSync(output)
    const entry=6+index*16
    header[entry]=header[entry+1]=size%256
    header.writeUInt16LE(1,entry+4)
    header.writeUInt16LE(32,entry+6)
    header.writeUInt32LE(png.length,entry+8)
    header.writeUInt32LE(offset,entry+12)
    offset+=png.length
    return png
  })
  writeFileSync('desktop/icon.png',images.at(-1))
  writeFileSync('packaging/windows/app.ico',Buffer.concat([header,...images]))
}finally{rmSync(cache,{recursive:true,force:true})}

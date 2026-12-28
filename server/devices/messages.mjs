// Only the human-readable callback page is negotiated. The device API uses
// stable machine values and never sends translated errors.
const pages={
  'zh-Hans':{complete:'设备管理已授权，可以关闭此窗口。'},
  en:{complete:'Device management is authorized. You can close this window.'}
}

export function pageLanguage(header=''){
  const preferences=[]
  for(const part of header.split(',')){
    const m=/^\s*([a-z]{2,8}(?:-[a-z\d]{1,8})*)(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(part)
    if(!m)continue
    const q=Number(m[2]??1)
    if(q===0)continue
    const tag=m[1].toLowerCase()
    const locale=Object.keys(pages).find(x=>x.toLowerCase()===tag)||
      Object.keys(pages).find(x=>x.split('-')[0]===tag.split('-')[0])
    if(locale)preferences.push({locale,q})
  }
  return preferences.sort((a,b)=>b.q-a.q)[0]?.locale||'zh-Hans'
}

export function completePage(req,res){
  const locale=pageLanguage(req.headers['accept-language'])
  res.setHeader('content-type','text/plain; charset=utf-8')
  res.setHeader('content-language',locale)
  res.setHeader('vary','Accept-Language')
  res.end(pages[locale].complete)
}

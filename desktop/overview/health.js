// Localized descriptions for the Agent's bounded, address-free health codes.
const networkHealth=(()=>{
 const messages={
   resolver:['私网域名配置受限','网络引擎未能读取系统 DNS 配置，设备名称可能无法解析。可尝试用私网 IP 访问。'],
   dns:['私网 DNS 配置受限','引擎无法正常配置域名解析。可尝试用私网 IP 访问。'],
   missing:['设备名称无法解析','系统未查到本机私网地址。可先复制私网 IP 访问设备。'],
   partial:['仅解析出部分地址','部分私网地址未返回。请检查本机的 IPv4 和 IPv6 设置。'],
   conflict:['域名地址不匹配','系统返回了不属于本机的地址。暂勿使用该域名，请核对 DNS 或代理设置。'],
   control:['等待服务器同步','暂时无法同步设备状态，已有连接可能仍可用。请检查服务器和代理。'],
   offline:['本机网络不可用','请检查 Wi-Fi 或网线，恢复联网后将重新检测。'],
   expired:['需要重新登录','本机授权已失效，请重新登录并确认设备。'],
   relay:['中继连接受限','直连仍可能可用。请检查中继服务和网络访问规则。'],
   firewall:['防火墙配置受限','部分连接可能被阻止。请核对本机防火墙规则。'],
   route:['路由配置受限','部分网段可能无法访问。请检查是否有其他 VPN 占用了相同网段。'],
   engine:['网络引擎有提示','未能确认影响范围。请查看网络健康记录或导出诊断报告。']
 }
 const dnsCodes=['resolver','dns','missing','partial','conflict']
 const action={rebind:'重新绑定网络接口',refresh:'刷新私网 DNS',restart:'请求重启网络引擎',failed:'上次修复请求失败'}
 function model(s,m={}){
   const d=m.diagnosis||{},x=d.issue||{},on=s.state==='Running'
   const code=on&&d.phase!=='checking'?(x.code||(!m.diagnosis&&(s.stale?'control':s.hasWarnings?'engine':''))):''
   const [title,hint]=messages[code]||[]
   const dns=dnsCodes.includes(code)
   const fixing=d.phase==='repairing'&&title
   const sync=['control','offline','expired'].includes(code)
   const state=fixing&&sync?'正在恢复连接':sync?title:'已连接'
   const repair=!!m.diagnosis&&['resolver','dns','missing','control','offline','relay'].includes(code)
   const text=fixing?(dns?'正在恢复私网域名服务，可暂用私网 IP。':'正在恢复网络连接，稍后会自动复查。'):hint
   return {code,title,text,state,fixing,repair,dns,on}
 }
 function open(){
   if(view!=='overview')page('overview')
   $('#healthDetails').showPopover({source:$('#healthOpen')})
 }
 async function run(repair){
   const identity={site:data.siteId,owner:data.self?.nodeId}
   const r=await network.call(repair?'repair':'recheck',identity).catch(()=>null)
   if(identity.site!==data.siteId||identity.owner!==data.self?.nodeId)return
   notify(r?.ok?(repair?'已请求修复，将自动复查':'已开始复查'):r?.cooldown?'刚刚已请求，请稍后再试':'未能开始，请检查连接和后台服务')
   if(r?.ok){setTimeout(()=>refresh(),1000);setTimeout(()=>refresh(),5500)}
 }
 function show(s,m={}){
   const d=m.diagnosis||{},x=d.issue||{},v=model(s,m)
   const live=v.on&&!s.stale&&s.self?.online!==false
   const dns=!s.magicDNS?'站点未启用':!s.dnsEnabled?'本机未启用':!live?'尚未检测':v.dns?v.title:
     d.checking?'检测中':({ok:'地址匹配',ipv4:'IPv4 可用',ipv6:'IPv6 可用',disabled:'未启用',missing:'未找到地址',partial:'地址不全',conflict:'地址冲突'})[m.dns?.code]||(d.resolverAt&&!d.resolverOK?'配置待检查':'未验证解析')
   const checks=[
     ['网络引擎',v.on?'运行中':s.state==='Stopped'?'已停止':'未就绪'],
     ['控制服务器',live?'已同步':v.on?'等待同步':'未连接'],
     ['私网 DNS',dns],
     ['中继路径',({active:'正在使用',limited:'连接受限'})[d.relay]||'暂无中继记录'],
     ['设备探测',({answered:'收到应答',unanswered:'连续无应答',unconfirmed:'单次未应答'})[d.peer]||'暂无探测记录']
   ]
   $('#healthChecks').replaceChildren(...checks.map(([name,val])=>{
     const row=el('div')
     if(/未找到|未应答|受限|冲突|待检查|未同步|等待同步|不全/.test(val))row.className='caution'
     row.title=name+' · '+val;row.append(el('span',name),el('strong',val));return row
   }))
   $('#checkDetails').replaceChildren(...Array.from($('#healthChecks').children,row=>row.cloneNode(true)))
   const badge=$('#healthBadge')
   badge.textContent=v.title||(m.unavailable?'监测服务不可用':!v.on?$('#state').textContent:d.phase==='checking'?'正在复查':m.health==='degraded'?'部分链路质量下降':live?'已连接':'等待同步')
   badge.title=badge.textContent
   badge.dataset.ok=!!(live&&!v.title&&!m.unavailable&&m.health!=='degraded')
   $('#healthDescription').textContent=v.text||(!v.on?'连接后可进行检查。':m.unavailable?'后台服务暂不可用，将自动重试。':'')
   const clock=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false})
   $('#healthDescription').hidden=!$('#healthDescription').textContent
   $('#healthInfo').textContent=[m.sampleAt&&'自动采集 '+clock(m.sampleAt),d.resolverAt&&('本机解析配置'+(d.resolverOK?'已就绪 ':'待核对 ')+clock(d.resolverAt)),v.title&&x.since&&'首次发现 '+clock(x.since),
     m.dns?.time&&'DNS 检查 '+clock(m.dns.time),v.title&&action[x.action],v.title&&x.attempts>0&&'尝试 '+x.attempts+' 次',
     v.repair&&!d.auto&&'自动修复已关闭',v.repair&&d.auto&&x.next>Date.now()&&'下次尝试 '+clock(x.next),
     v.dns&&d.restartAfter>Date.now()&&'重启保护中'].filter(Boolean).join(' · ')
   $('#healthRepair').hidden=!v.repair
   $('#healthRepair').textContent=v.dns?'修复 DNS':'修复连接'
   $('#healthRepair').disabled=!!v.fixing||!!m.paused
   $('#healthCheck').disabled=!d.issue||!v.on||!!d.checking||!!m.paused||v.code==='expired'
   $('#healthCheck').textContent=d.checking?'检测中…':'复查连接与 DNS'
   $('#healthLogin').hidden=v.code!=='expired'
 }
 function bind(){
   $('#healthDetails').addEventListener('click',e=>{
     if(e.target.closest('#localAction,#healthLogin,#healthEvents,#healthExport'))$('#healthDetails').hidePopover()
   },true)
   $('#healthRepair').onclick=()=>run(true)
   $('#healthCheck').onclick=()=>run(false)
   $('#healthLogin').onclick=()=>perform('login')
   $('#healthEvents').onclick=()=>$('#allEvents').click()
   $('#healthExport').onclick=()=>$('#exportReport').click()
 }
 return {model,show,bind,open}
})()
if(typeof module!=='undefined')module.exports=networkHealth
else networkHealth.bind()

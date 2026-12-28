var L=typeof module==='undefined'?globalThis.L:require('../i18n')
// Localized descriptions for the Agent's bounded, address-free health codes.
const networkHealth=(()=>{
 const messages=L.table(()=>({
   resolver:[L('health.resolver'),L('health.resolverHint')],
   dns:[L('health.dns'),L('health.dnsHint')],
   missing:[L('health.missing'),L('health.missingHint')],
   partial:[L('health.partial'),L('health.partialHint')],
   conflict:[L('health.conflict'),L('health.conflictHint')],
   control:[L('health.control'),L('health.controlHint')],
   offline:[L('health.offline'),L('health.offlineHint')],
   expired:[L('health.expired'),L('health.expiredHint')],
   relay:[L('health.relay'),L('health.relayHint')],
   firewall:[L('health.firewall'),L('health.firewallHint')],
   route:[L('health.route'),L('health.routeHint')],
   engine:[L('health.engine'),L('health.engineHint')]
 }))
 const dnsCodes=['resolver','dns','missing','partial','conflict']
 const action=L.table(()=>({preserve:L('health.preserve'),rebind:L('health.rebind'),refresh:L('health.refresh'),restart:L('health.restart'),failed:L('health.failed')}))
 function model(s,m={}){
   const d=m.diagnosis||{},x=d.issue||{},on=s.state==='Running'
   const code=on&&d.phase!=='checking'?(x.code||(!m.diagnosis&&(s.stale?'control':s.hasWarnings?'engine':''))):''
   const flow=d.continuity
   const receiving=code==='control'&&flow?.receiving&&flow.receivedAt>=x.since&&flow.receivedAt<=Date.now()&&Date.now()-flow.receivedAt<=20000
   const [title,hint]=receiving?[L('health.delayed'),L('health.delayedHint')]:messages[code]||[]
   const dns=dnsCodes.includes(code)
   const fixing=!receiving&&d.phase==='repairing'&&title
   const sync=['control','offline','expired'].includes(code)
   const state=receiving?L('health.receiving'):fixing&&sync?L('health.restoring'):sync?title:L('common.connected')
   const repair=!receiving&&!!m.diagnosis&&['resolver','dns','missing','control','offline','relay'].includes(code)
   const text=fixing?(dns?L('health.repairingDns'):L('health.repairing')):hint
   return {code,title,text,state,fixing,repair,dns,on,receiving}
 }
 function open(){
   if(view!=='overview')page('overview')
   $('#healthDetails').showPopover({source:$('#healthOpen')})
 }
 async function run(repair){
   const identity={site:data.siteId,owner:data.self?.nodeId}
   const r=await network.call(repair?'repair':'recheck',identity).catch(()=>null)
   if(identity.site!==data.siteId||identity.owner!==data.self?.nodeId)return
   notify(r?.ok?(repair?L('health.requested'):L('health.started')):r?.cooldown?L('health.cooldown'):L('health.unavailable'))
   if(r?.ok){setTimeout(()=>refresh(),1000);setTimeout(()=>refresh(),5500)}
 }
 function show(s,m={}){
   const d=m.diagnosis||{},x=d.issue||{},v=model(s,m)
   const live=v.on&&!s.stale&&s.self?.online!==false
   const dns=!s.magicDNS?L('health.siteOff'):!s.dnsEnabled?L('health.localOff'):!live?L('health.untested'):v.dns?
     ({dns:L('health.limited'),resolver:L('health.review'),missing:L('health.notFound'),partial:L('health.incomplete'),conflict:L('health.addressConflict')})[v.code]||v.title:
     d.checking?L('health.testing'):({ok:L('health.matched'),ipv4:L('health.ipv4'),ipv6:L('health.ipv6'),disabled:L('diagnostics.disabled'),missing:L('health.notFound'),partial:L('health.incomplete'),conflict:L('health.addressConflict')})[m.dns?.code]||(d.resolverAt&&!d.resolverOK?L('health.review'):L('health.unverified'))
   const checks=[
     [L('health.engineName'),v.on?L('health.running'):s.state==='Stopped'?L('health.stopped'):L('health.notReady'),s.state==='NoState'],
     [L('health.server'),v.code==='expired'?L('health.authExpired'):live?L('health.synced'):v.on?L('common.syncPending'):L('common.notConnected'),v.code==='expired'||(v.on&&!live)],
     [L('common.dns'),dns,!!s.magicDNS&&!!s.dnsEnabled&&live&&(v.dns||(!d.checking&&(['missing','partial','conflict'].includes(m.dns?.code)||!!d.resolverAt&&!d.resolverOK)))],
     [L('health.relayPath'),({active:L('health.active'),limited:L('health.limited')})[d.relay]||L('health.noRelay'),d.relay==='limited'],
     [L('health.peer'),v.receiving?L('health.paused'):({answered:L('health.answered'),unanswered:L('health.unanswered'),unconfirmed:L('health.missed')})[d.peer]||L('health.noProbes'),!v.receiving&&['unanswered','unconfirmed'].includes(d.peer)]
   ]
   $('#healthChecks').replaceChildren(...checks.map(([name,val,caution])=>{
     const row=el('div')
     if(caution)row.className='caution'
     row.title=name+' · '+val;row.append(el('span',name),el('strong',val));return row
   }))
   $('#checkDetails').replaceChildren(...Array.from($('#healthChecks').children,row=>row.cloneNode(true)))
   const badge=$('#healthBadge')
   badge.textContent=v.title||(m.unavailable?L('health.unavailableService'):!v.on?$('#state').textContent:d.phase==='checking'?L('health.rechecking'):m.health==='degraded'?L('health.degraded'):live?L('common.connected'):L('common.syncPending'))
   badge.title=badge.textContent
   badge.dataset.ok=!!(live&&!v.title&&!m.unavailable&&m.health!=='degraded')
   $('#healthDescription').textContent=v.text||(!v.on?L('health.connect'):m.unavailable?L('health.retrying'):'')
   const clock=t=>new Date(t).toLocaleTimeString(L.locale,{hour12:false})
   $('#healthDescription').hidden=!$('#healthDescription').textContent
   $('#healthInfo').textContent=[m.sampleAt&&L('health.sampled',{time:clock(m.sampleAt)}),!live&&d.continuity?.syncedAt&&L('health.syncedAt',{time:clock(d.continuity.syncedAt)}),v.receiving&&L('health.receivedAt',{time:clock(d.continuity.receivedAt)}),d.resolverAt&&(L('health.resolverAt',{state:d.resolverOK?L('health.ready'):L('health.pending'),time:clock(d.resolverAt)})),v.title&&x.since&&L('health.firstSeen',{time:clock(x.since)}),
     m.dns?.time&&L('health.dnsAt',{time:clock(m.dns.time)}),v.title&&action[x.action],v.title&&x.attempts>0&&L('health.attempts',{count:x.attempts}),
     v.repair&&!d.auto&&L('health.manual'),v.repair&&d.auto&&x.next>Date.now()&&L('health.next',{time:clock(x.next)}),
     v.dns&&d.restartAfter>Date.now()&&L('health.cooldownRestart')].filter(Boolean).join(' · ')
   $('#healthRepair').hidden=!v.repair
   $('#healthRepair').textContent=v.dns?L('health.repairDns'):L('overview.repair')
   $('#healthRepair').disabled=!!v.fixing||!!m.paused
   $('#healthCheck').disabled=!d.issue||!v.on||!!d.checking||!!m.paused||v.code==='expired'
   $('#healthCheck').textContent=d.checking?L('diagnostics.testing'):L('overview.checkDns')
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

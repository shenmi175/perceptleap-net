// Renderer for terminal-to-terminal ACLs. A rule is a source set, one
// destination and one transport. The server supplies the effective mode.
const endpointAccess=(()=>{
 function tabs(box,selected,select){
   const nav=el('div',null,'fleet-tabs')
   nav.setAttribute('role','group');nav.setAttribute('aria-label',L('policy.type'))
   for(const [key,label] of [['peers',L('devices.personal')],['servers',L('common.server')],['groups',L('policy.groups')]]){
     const b=button(label,()=>select(key))
     b.setAttribute('aria-pressed',String(selected===key))
     nav.append(b)
   }
   box.append(nav)
 }
 function render(box,s,{editorFor,run,matrix}){
   const {rules,mode}=s.peers,draft=mode==='account'
   const device=id=>s.devices.find(d=>d.id===id)
   const cross=(to,ids)=>ids.filter(id=>{
     const src=device(id),dest=device(to)
     return src?.accountIndex&&dest?.accountIndex?src.accountIndex!==dest.accountIndex:!s.mine.includes(to)||!s.mine.includes(id)
   }).length
   const scope=el('div',null,'access-mode')
   const desc=el('div')
   desc.append(el('strong',draft?L('policy.sameAccount'):L('policy.rulesOnly')),el('small',draft?
    L('policy.sameAccountHint'):L('policy.rulesOnlyHint')))
   scope.append(desc,button(draft?L('policy.enableRules'):L('policy.restore'),()=>run({
    op:'mode',mode:draft?'restricted':'account',revision:s.revision})))
   const heading=el('div',null,'line'),title=draft?L('policy.drafts'):L('policy.active')
   const create=button(L('policy.add'),()=>edit(),'primary')
   create.disabled=s.devices.length<2
   heading.append(el('strong',title+' · '+rules.length),create)
   box.append(scope,heading)
   const wrap=el('div',null,'access-grid')
   if(!rules.length){
     const state=s.devices.length<2?L('policy.needTwo'):draft?L('policy.prepare'):L('policy.noAccess')
     wrap.append(el('p',state));box.append(wrap);return
   }
   const table=el('table'),head=el('tr')
   head.append(el('th',L('policy.destinationPort')))
   for(const d of s.devices){
     const th=el('th',d.name)
     th.title=d.ips.join(' · ');head.append(th)
   }
   table.append(head)
   for(const r of rules){
     const tr=el('tr'),th=el('th'),name=device(r.to)?.name
     const group=s.groups.find(g=>g.id===r.group)
     th.append(button(name+' · '+r.proto.toUpperCase()+' '+r.port,()=>edit(r),'link'),
       el('small',L('policy.members',{group:group?group.label:L('policy.selected'),count:r.ids.length,scope:cross(r.to,r.ids)?L('policy.across'):''})))
     tr.append(th)
     for(const d of s.devices){
       const active=r.ids.includes(d.id)
       const cell=el('td',d.id===r.to?L('policy.destination'):active?'✓':'—',active&&!draft?'allowed':'')
       cell.title=d.name+' → '+name+' · '+(active?(draft?L('policy.pending'):L('policy.granted')):L('policy.notGranted'))
       tr.append(cell)
     }
     table.append(tr)
   }
   wrap.append(table);box.append(wrap,el('small',L('policy.hint')))

   function edit(rule){
     const form=editorFor(rule?L('policy.editEndpoint'):L('policy.addEndpoint'))
     const target=el('select'),protocol=el('select'),port=el('input'),group=el('select')
     port.type='number';port.required=true;port.min='1';port.max='65535';port.placeholder='1–65535'
     for(const d of s.devices)target.add(new Option(d.name+' · '+d.ips[0]+(s.mine.includes(d.id)?'':L('policy.otherAccount')),d.id))
     for(const key of ['tcp','udp'])protocol.add(new Option(key.toUpperCase(),key))
     if(rule){
       target.value=rule.to;protocol.value=rule.proto;port.value=rule.port
       target.disabled=protocol.disabled=port.disabled=true
     }
     group.add(new Option(L('policy.selected'),''))
     for(const g of s.groups)group.add(new Option(L('policy.groupSize',{group:g.label,count:g.ids.length}),g.id))
     group.value=rule?.group||''
     const controls=el('div',null,'fleet-controls')
     for(const [text,input] of [[L('policy.target'),target],[L('policy.protocol'),protocol],[L('policy.port'),port]]){
       const label=el('label',text)
       input.setAttribute('aria-label',text);label.append(input);controls.append(label)
     }
     const line=el('div',null,'line'),fields=el('div',null,'fleet-devices')
     group.setAttribute('aria-label',L('policy.sourceGroup'))
     line.append(el('strong',L('policy.allowedSources')),group)
     for(const d of s.devices){
       const label=el('label'),cb=el('input')
       cb.type='checkbox';cb.value=d.id;cb.checked=!rule?.group&&!!rule?.ids.includes(d.id)
       label.append(cb,d.name+' · '+d.ips[0])
       label.append(el('small'))
       fields.append(label)
     }
     function update(){
       for(const opt of group.options){
         opt.disabled=!!s.groups.find(g=>g.id===opt.value)?.ids.includes(target.value)
         if(opt.disabled&&opt.selected)group.value=''
       }
       fields.hidden=!!group.value
       for(const box of fields.querySelectorAll('input')){
         box.parentElement.hidden=box.value===target.value
         if(box.value===target.value)box.checked=false
         box.parentElement.querySelector('small').textContent=cross(target.value,[box.value])?L('policy.crossAccount'):(!s.mine.includes(box.value)?L('policy.anotherAccount'):'')
       }
     }
     target.onchange=group.onchange=update
     update()
     const actions=el('div',null,'actions')
     function submit(remove=false){
       if(!port.reportValidity())return
       const ids=remove||group.value?[]:[...fields.querySelectorAll('input:checked')].map(b=>b.value)
       const item={to:target.value,port:port.valueAsNumber,proto:protocol.value}
       if(!remove&&!group.value&&!ids.length)return notify(L('policy.pickSource'))
       if(!rule&&rules.some(r=>r.to===item.to&&r.port===item.port&&r.proto===item.proto))return notify(L('policy.duplicate'))
       const selected=remove?[]:group.value?s.groups.find(g=>g.id===group.value).ids:ids
       run({...item,op:'peer',existing:!!rule,cross:cross(item.to,selected),ids,mode,target:device(item.to).name,group:remove?'':group.value,revision:s.revision,
         label:remove?L('policy.remove'):group.value?group.selectedOptions[0].textContent:L('policy.selected')})
     }
     actions.append(button(L('common.return'),()=>matrix('peers'),'link'))
     if(rule)actions.append(button(draft?L('policy.deleteDraft'):L('policy.revoke'),()=>submit(true),'danger'))
     actions.append(button(draft?L('policy.saveDraft'):L('policy.save'),()=>submit(),'primary'))
     form.append(controls,line,fields,el('small',draft?L('policy.inactive'):L('policy.newConnections')),actions)
   }
 }
 // A Docker sidecar can receive mapped TCP traffic. Only a native
 // host can originate connections on behalf of local applications.
 function between(box,s,{editorFor,run,matrix}){
   if(!s.serverLinks)return
   const list=s.servers.filter(r=>r.nodeId)
   const candidates=list.filter(r=>r.fresh&&!r.locked)
   const targets=src=>candidates.filter(d=>d!==src&&(d.native||d.services.length))
   const sources=candidates.filter(r=>r.native&&targets(r).length)
   if(!s.serverLinks.length&&!sources.length)return
   const server=id=>list.find(r=>r.nodeId===id)
   const targetName=id=>server(id)?.display||server(id)?.name||'#'+id
   const heading=el('div',null,'line')
   heading.append(el('strong',L('policy.links',{count:s.serverLinks.length})))
   if(sources.length)heading.append(button(L('policy.addServerRule'),()=>edit(),'link'))
   box.append(heading)
   for(const rule of s.serverLinks){
     const row=el('div',null,'line')
     row.append(el('small',targetName(rule.from)+' → '+targetName(rule.to)+' · '+rule.proto.toUpperCase()+' '+rule.port),
       button(L('common.revoke'),()=>submit(rule,true),'link danger'))
     box.append(row)
   }
   function submit(rule,remove){
     run({...rule,op:'serverLink',remove,revision:s.revision,label:targetName(rule.from)+' → '+targetName(rule.to)})
   }
   function edit(){
     const form=editorFor(L('policy.between'))
     const from=el('select'),to=el('select'),proto=el('select'),port=el('input'),mapped=el('select')
     for(const r of sources)from.add(new Option(targetName(r.nodeId),r.nodeId))
     for(const k of ['tcp','udp'])proto.add(new Option(k.toUpperCase(),k))
     port.type='number';port.min='1';port.max='65535';port.required=true;port.placeholder='1–65535'
     function field(label,input){
       const row=el('label',label,'catalog-field')
       input.setAttribute('aria-label',label);row.append(input);form.append(row)
       return row
     }
     field(L('policy.sourceServer'),from);field(L('policy.targetServer'),to);field(L('policy.transport'),proto)
     const literal=field(L('policy.port'),port),published=field(L('policy.mapped'),mapped)
     function destination(){
       const dest=server(to.value)
       literal.hidden=proto.disabled=!dest.native
       published.hidden=dest.native
       mapped.replaceChildren()
       if(!dest.native){
         proto.value='tcp'
         for(const m of dest.services)mapped.add(new Option(m.port+' → '+m.target,m.port))
       }
     }
     function source(){
       to.replaceChildren()
       for(const r of targets(server(from.value)))to.add(new Option(targetName(r.nodeId),r.nodeId))
       destination()
     }
     from.onchange=source;to.onchange=destination;source()
     const actions=el('div',null,'actions')
     actions.append(button(L('common.return'),()=>matrix('servers'),'link'),button(L('policy.addGrant'),()=>{
       if(!literal.hidden&&!port.reportValidity())return
       const p=literal.hidden?Number(mapped.value):port.valueAsNumber
       if(s.serverLinks.some(l=>l.from===from.value&&l.to===to.value&&l.port===p&&l.proto===proto.value))return notify(L('policy.exists'))
       submit({from:from.value,to:to.value,port:p,proto:proto.value},false)
     },'primary'))
     form.append(el('small',L('policy.direction')),actions)
   }
 }
 return {tabs,render,between}
})()

const {test}=require('node:test')
const assert=require('node:assert/strict')
const {handle}=require('../desktop/fleet/client')

test('the existing policy confirmation distinguishes draft edits and revoking new connections',async()=>{
  const peer={op:'peer',mode:'restricted',target:'nas',to:'3',ids:[],port:443}
  const dialogs=[]
  const stepUp=()=>assert.fail('cancelled confirmations must never request credentials')
  const confirm=(title,detail)=>{dialogs.push({title,detail});return false}
  for(const [cmd,warn] of [
    [peer,true],[{...peer,mode:'account'},false],
    [{...peer,ids:['4'],existing:true},true],[{...peer,ids:['4']},false],
    [{op:'grant',name:'nas',port:443,ids:[]},true],
    [{op:'serverLink',from:'1',to:'2',port:22,remove:true},true],
    [{op:'group',count:0},false],[{op:'group',count:2},true],[{op:'ungroup',count:2},true]
  ]){
    assert.deepEqual(await handle(cmd,{stepUp},confirm,'https://mesh.test'),{cancel:true})
    const {title,detail}=dialogs.at(-1)
    assert.equal(detail.includes('已有连接可能继续'),warn,JSON.stringify(cmd))
    if(cmd.mode==='account')assert.match(title,/草稿/)
    if(cmd===peer)assert.match(title,/撤销/)
  }
})

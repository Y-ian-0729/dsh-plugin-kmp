import test from 'node:test'
import assert from 'node:assert/strict'
import {createService} from '../src/host.js'
import {contract,metadata} from '../src/contract.js'

function environment(){
  const seen=[]
  const services={
    sessionController:{resolveAgent:async id=>id==='test'?{agent:{model:{current:()=>({provider:'qa',model:'math'})}}}:null},
    translator:{
      resolve:spec=>spec,
      translate(spec){seen.push(spec);return '本地模拟译文'}
    },
    attachments:{saveImage:async input=>{seen.push(input);return {id:'attachment'}}},
  }
  const llm={
    resolveModelInfo:async()=>({inputModalities:['text','image']}),
    async *stream(request){
      seen.push(request)
      yield {type:'reasoning-delta',text:'do not display'}
      yield {type:'text-delta',text:'第一句'}
      yield {type:'text-delta',text:'第二句'}
      yield {type:'finish',reason:{kind:'stop'}}
    }
  }
  const service=createService({get:key=>services[key],llm})
  const send=options=>JSON.stringify({text:'Some English text.',sessionId:'test',...options})
  return {seen,service,send,llm,signal:new AbortController().signal}
}

test('client and host share a strict string-only RPC contract with cancellation',()=>{
  assert.equal(contract.descriptors,metadata.invocations)
  for(const d of contract.descriptors){
    assert.equal(d.cancellation.parameter,'signal')
    const codec=d.parameters[0].strictCodec.create()
    assert.equal(codec.parse('hello'),'hello')
    assert.throws(()=>codec.parse({}))
    assert.throws(()=>codec.parse('x'.repeat(6_000_001)))
  }
})
test('the built-in translator receives no conversation reference and rejects unknown services',async()=>{
  const {seen,service,signal,send}=environment()
  for(const provider of ['bing','google']){
    assert.equal(await service.translate(send({provider}),signal),'本地模拟译文')
    assert.deepEqual(seen.pop(),{provider,targetLanguage:'zh',text:'Some English text.'})
  }
  for(const overrides of [{provider:'unknown'},{sessionId:''},{text:'a'.repeat(4001)}]){
    await assert.rejects(service.translate(send({provider:'bing',...overrides}),signal))
  }
  assert.equal(seen.length,0)
})
test('model requests use the selected session model without tools or assistant reasoning',async()=>{
  const {seen,service,signal,send}=environment()
  assert.equal(await service.translate(send({provider:'model'}),signal),'第一句第二句')
  assert.equal(seen[0].model,'math')
  assert.equal(seen[0].tools,undefined)
  assert.match(seen[0].system,/简体中文/)
  const image='data:image/png;base64,YWJj'
  assert.deepEqual(JSON.parse(await service.explainOnce(send({image}),signal)),{text:'第一句第二句'})
  assert.equal(seen[1].mediaType,'image/png')
  assert.equal(seen[2].messages[0].content[1].attachment.id,'attachment')
  assert.match(JSON.parse(await service.explainOnce(send({image:'https://invalid.test'}),signal)).error,/图片无效/)
  await assert.rejects(service.translate(send({sessionId:'invalid',provider:'model'}),signal))
})
test('a truncated response never becomes a successful translation or leaks internal errors',async()=>{
  const {service,signal,send,llm}=environment()
  llm.stream=async function*(){yield {type:'text-delta',text:'partial'}}
  await assert.rejects(service.translate(send({provider:'model'}),signal))
  llm.stream=async function*(){throw Error('private server detail')}
  const result=JSON.parse(await service.explainOnce(send(),signal))
  assert.doesNotMatch(result.error,/private server/)
  assert.ok(result.error)
})

test('a partial model translation gets one same-provider correction without restoring sensitive slots', async()=>{
  const {service,signal,send,llm,seen}=environment()
  llm.stream=async function*(req){
    seen.push(req)
    yield {type:'text-delta',text:seen.length===1?'用 English 核对 <KMP0> 的 apples 和 oranges。':'用英文核对 <KMP0> 的苹果和橙子。'}
    yield {type:'finish',reason:{kind:'stop'}}
  }
  const result=await service.translate(send({text:'Check <KMP0> apples and oranges in English.',provider:'model'}),signal)
  assert.equal(result,'用英文核对 <KMP0> 的苹果和橙子。')
  assert.equal(seen.length,2)
  assert.equal(seen[0].provider,seen[1].provider)
  assert.deepEqual(seen[0].messages,seen[1].messages)
  assert.notEqual(seen[0].system,seen[1].system)
})

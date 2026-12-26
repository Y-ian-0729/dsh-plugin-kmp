// A narrow Typert contract shared by the browser and host. Inputs are validated again at dispatch.
export const name='dsh-plugin-kmp'
const codec = {
  mode:'strict', typeSymbol:name+'#text',
  jsonSchema:{type:'string',maxLength:6_000_000},
  create:()=>({parse(value) {
    if(typeof value!=='string'||value.length>6_000_000) throw new TypeError('KMP 参数无效或过长')
    return value
  }})
}
codec.schema=codec.create()
export const contract = {
  package:name,
  descriptors:['translate','explain','explainOnce'].map(method=>({
    id:name+'#kmpStudy/'+method,service:'kmpStudy',namespace:'kmpStudy',method,
    invocation:{kind:'direct'}, ...(method==='explain'?{mode:'stream'}:{}),
    parameters:[{name:'request',wire:'request',source:'json',codec,strictCodec:codec}],
    cancellation:{parameter:'signal'},result:codec,
  }))
}
export const metadata = {
  package:name,face:'host',schemas:[],model:{services:[],events:[],objects:[]},
  invocations:contract.descriptors
}

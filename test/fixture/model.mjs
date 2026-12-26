// Local OpenAI-compatible deterministic stream for a disposable DSH profile.
// No credentials, request bodies or user prompts are written to disk.
import {createServer} from 'node:http'
export function createModel(){
  return createServer(async (req,res)=>{
  if(req.method!=='POST'||!req.url.endsWith('/chat/completions'))return res.writeHead(404).end()
  let raw=''
  for await(const chunk of req)raw+=chunk
  const {messages,model}=JSON.parse(raw)
  const system=JSON.stringify(messages.filter(m=>m.role==='system'||m.role==='developer'))
  const translation=system.includes('翻译为简体中文')
  const question=system.includes('中文学习助手')
  const text=JSON.stringify(messages.at(-1))
  res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
  function send(delta,finish_reason=null){
    res.write('data: '+JSON.stringify({id:'chatcmpl-kmp',created:123,object:'chat.completion.chunk',model,
      choices:[{index:0,delta,finish_reason}]})+'\n\n')
  }
  send({role:'assistant'})
  if(!translation&&!question){
    send({reasoning_content:'I will review the project structure. '})
    await new Promise(resolve=>setTimeout(resolve,450))
    send({reasoning_content:'Then I will check the tests.'})
  }
  const answer=translation?(text.includes('finished')?'检查已完成。':(text.includes('review')?'我会检查项目结构。':'')+(text.includes('tests')?'然后检查测试。':''))
    :question?(text.includes('image_url')?'已收到测试图片。':'这是独立讲解。勾股定理为 $a^2+b^2=c^2$。'):'The review is finished.'
  send({content:answer.slice(0,4)})
  send({content:answer.slice(4)})
  send({},'stop')
  res.end('data: [DONE]\n\n')
  })
}

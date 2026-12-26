// Usage: node scripts/smoke.mjs <executable> <cli.js> [chrome executable]
// The host, its model and the browser run against a fresh local test profile.
import {chromium} from 'playwright-core'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync} from 'node:fs'
import {createServer} from 'node:net'
import {resolve,join,basename} from 'node:path'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {createModel} from '../test/fixture/model.mjs'

const [exe,entry,browserExe]=process.argv.slice(2)
assert(exe&&entry,'请传入 DSH 的 Node 或 Electron 路径、CLI 入口和可选 Chromium 路径')
const cwd=fileURLToPath(new URL('../',import.meta.url))
const output=join(cwd,'dist','smoke')
mkdirSync(output,{recursive:true})
const profiles=join(cwd,'.test-profiles')
mkdirSync(profiles,{recursive:true})
const home=mkdtempSync(join(profiles,'profile-'))
const env={...process.env,DSH_HOME:home,KMP_TEST:'local-test-only'}
if(!/^node(?:\.exe)?$/i.test(basename(exe)))env.ELECTRON_RUN_AS_NODE='1'
const options={env,cwd:join(cwd,'dist'),windowsHide:true}
const dsh=['--expose-internals',resolve(entry)]
const run=(...args)=>execFileSync(exe,[...dsh,...args],{...options,encoding:'utf8',timeout:180000})
const version=run('--version').trim()
const target=JSON.parse(readFileSync(join(cwd,'dist','index.json'),'utf8')).builds.find(t=>t.host===version)
assert(target,'找不到此 DSH 的插件版本')
run('web','--help')
run('plugin','--profile','web','add','./'+target.file)
const listener=createServer().listen(0,'127.0.0.1')
await once(listener,'listening')
const port=listener.address().port
listener.close()
const model=createModel().listen(0,'127.0.0.1')
await once(model,'listening')
let host,browser,page
try{
  writeFileSync(join(home,'profiles','web','cordis.patch.yml'),`- id: llm-pi-ai
  name: '@deepseek-ai/dsh-llm-pi-ai'
  config:
    providers:
      kmp-test:
        displayName: KMP QA
        apiKeyEnv: KMP_TEST
        api: openai-completions
        baseURL: http://127.0.0.1:${model.address().port}/v1
        models:
          - id: mock-kmp
            name: KMP QA
            input: [text, image]
            contextWindow: 65536
            maxTokens: 8192
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: kmp-test
    model: mock-kmp
`)
  const workspace=mkdtempSync(join(profiles,'workspace-'))
  host=spawn(exe,[...dsh,'web','--host','127.0.0.1','--port',String(port),'--no-open'],{...options,cwd:workspace})
  host.stderr.on('data',chunk=>console.error(chunk.toString().replace(/https?:\/\/\S+/g,'[URL]').slice(0,400)))
  const url=await new Promise((ok,fail)=>{
    const timeout=setTimeout(()=>fail(Error('DSH 启动超时')),100000)
    host.once('exit',()=>{clearTimeout(timeout);fail(Error('DSH 已退出'))})
    host.stdout.on('data',chunk=>{
      const match=chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+\/[^\s]+/)
      if(match){clearTimeout(timeout);ok(match[0])}
    })
  })
  browser=await chromium.launch({headless:true,executablePath:browserExe})
  page=await browser.newPage({locale:'zh-CN',viewport:{width:1460,height:960}})
  page.setDefaultTimeout(35000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',message=>{
    if(['warning','error'].includes(message.type()))console.log(message.type(),message.text().replace(/https?:\/\/\S+/g,'[URL]').slice(0,200))
  })
  const find=text=>page.getByText(text,{exact:true}).first()
  // DSH may present its welcome dialog after the composer is already visible.
  await page.addLocatorHandler(find('继续'),async button=>{await button.click()})
  await page.goto(url,{waitUntil:'domcontentloaded'})
  const ready=page.locator('[data-composer-input=true]')
  await ready.first().waitFor({timeout:90000})
  await find('KMP QA').waitFor({timeout:90000})
  await page.getByRole('button',{name:'打开右侧边栏'}).click()
  await find('KMP 学习').click()
  const pane=page.locator('.kmph-root')
  const click=text=>pane.getByText(text,{exact:true}).first().click()
  await click('开启翻译')
  await pane.locator('select').selectOption('model')
  await click('同时翻译最终回答')
  await click('确认开启')
  await click('双语')
  const composer=page.locator('[data-composer-input=true]').first()
  await composer.fill('检查项目进度')
  await composer.press('Enter')
  await pane.getByText(/然后检查测试/).waitFor()
  await pane.getByText('检查已完成。',{exact:true}).waitFor()
  assert.match(await pane.innerText(),/I will review the project structure/)
  await page.screenshot({path:join(output,version+'.png')})
  await click('讲一下')
  await pane.locator('math').waitFor()
  await click('带回对话')
  await pane.getByText(/已放入主对话草稿/).waitFor({timeout:3000})
  await click('存为卡片')
  await click('保存卡片')
  await pane.locator('.kmph-card').first().click()
  await click('考考我')
  await click('展开参考答案')
  await pane.locator('.kmph-answer:visible math').waitFor()
  await click('完成自测')
  await click('全部卡片')
  await find('存卡').click()
  const answer=pane.locator('textarea[placeholder^="记录结论"]')
  await answer.waitFor()
  assert.equal(await answer.inputValue(),'The review is finished.')
  await click('保存卡片')
  await pane.getByText(/当前工作区 · 2 张/).waitFor()
  await click('讲解')
  await pane.locator('input[type=file]').setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:await pane.locator('.kmph-header').screenshot()})
  await pane.locator('.kmph-thumb').waitFor()
  await pane.locator('[title^="发送提问"]').click()
  await pane.getByText('已收到测试图片。',{exact:true}).waitFor()
  assert.deepEqual(errors,[])
  console.log(version+' 安装、侧栏、过程翻译与原文、讲解、草稿、卡片、自测、图片通过')
}catch(error){
  if(page){
    await page.screenshot({path:join(output,version+'-error.png')}).catch(()=>{})
    console.log((await page.locator('body').innerText().catch(()=>'')).slice(-450))
  }
  console.error(error.message.replace(/https?:\/\/\S+/g,'[URL]').slice(0,600))
  process.exitCode=1
}finally{
  await browser?.close()
  host?.kill()
  model.closeAllConnections()
  model.close()
}

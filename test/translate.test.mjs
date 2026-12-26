import test from 'node:test'
import assert from 'node:assert/strict'
import { localize, translateText } from '../src/translate.js'

const offline = () => assert.fail('Unexpected request')

test('fixed statuses and technical-only material stay local', async () => {
  const items = [
    ['  Thinking...  ', '  正在思考...  '],
    ['Running pnpm test', '正在运行 pnpm test'],
    ['  Reading file: src/search.ts\r\nCompleted', '  正在读取文件 src/search.ts\r\n已完成'],
    ['Retrying in 5 seconds.', '将在 5 秒后重试。'],
    ['Test failed. Expected 2 results, received 0.', '测试失败。预期得到 2 条结果，实际得到 0 条。'],
    ['Waiting for approval', '正在等待批准'],
    ['已读取 src/SearchWidget.tsx 与 C:\\my dir\\config.json'],
    ['git status --short\npnpm build\nnode --check server.js'],
    ['正在运行 pnpm test'],
    ['\x60\x60\x60js\nconsole.log("hello")\n\x60\x60\x60'],
    ['\x60\x60\x60js\nThis code block is not closed yet.'],
    ['diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old content\n+new content'],
    ['{"message":"this is data"}\nconst name = "value"'],
    ['\n \t  '], [''],
  ]
  for (const [text, expected = text] of items) {
    assert.equal(localize(text), expected, text)
    assert.equal(await translateText(text, offline), expected, text)
  }
  assert.equal(localize('I will check the dependency tree.'), null)
})

test('masks protected text and translates the surrounding English', async () => {
  const text = '正在处理。 I see \x60pnpm build\x60 failing on src/index.ts with ENOENT at 09:00。'
  const calls = []
  const out = await translateText(text, query => {
    calls.push(query)
    return query.replace('I see ', '发现 ').replace('failing on','失败于').replace('with','错误').replace('at','时间')
  })
  assert.equal(out, '正在处理。 发现 \x60pnpm build\x60 失败于 src/index.ts 错误 ENOENT 时间 09:00。')
  assert.equal(calls.length, 1)
  assert.doesNotMatch(calls[0], /正在|pnpm|index|ENOENT|09:00/)
})

test('protects commands, paths, identifiers, URLs, formulas and Markdown', async () => {
  const text = [
    'Run pnpm build before proceeding.',
    'Check https://example.org/a?q=test for details.',
    'Open C:\\Some Folder\\index.ts and call getUserName() with user_id or $x + y$.',
    '~~~js\nnever send this source line\n~~~',
    'Inspect \x60git log -1\x60 and \x60command --value $1\x60.',
  ].join('\r\n')
  const requests = []
  const phrases = [
    ['Run ', '运行 '], ['before proceeding.', '后继续。'], ['Check ', '查看 '], ['for details.', '了解细节。'],
    ['Open ', '打开 '], ['and call', '并调用'], ['with', '使用'], ['or', '或'], ['Inspect ', '检查 '], ['and', '以及'],
  ]
  const translate = query => phrases.reduce((value,[en,zh])=>value.replace(en,zh),query)
  const result = await translateText(text, query => { requests.push(query); return translate(query) })
  assert.equal(result, [
    '运行 pnpm build 后继续。', '查看 https://example.org/a?q=test 了解细节。',
    '打开 C:\\Some Folder\\index.ts 并调用 getUserName() 使用 user_id 或 $x + y$.',
    '~~~js\nnever send this source line\n~~~',
    '检查 \x60git log -1\x60 以及 \x60command --value $1\x60.',
  ].join('\r\n'))
  assert.doesNotMatch(requests.join(' '), /pnpm|example|Folder|User|user_id|x \+ y|source line|git|command/)
})

test('common credential and PEM forms never appear in provider requests', async () => {
  const text = [
    'Check the environment.',
    'Authorization: Bearer secretValue',
    'cookie: first=secretValue; second=secretValue',
    'OPENAI_API_KEY = "secretValue"',
    'API_KEY:',
    '  secretValue',
    'Your password is secretValue',
    'Sensitive sk-proj-secretValue hidden here',
    'Token ghp_secretValue',
    'https://user:secretValue@private.invalid/',
    '-----BEGIN RSA PRIVATE KEY-----',
    'secretValue more data',
    '-----END RSA PRIVATE KEY-----',
    'Then inspect the result.',
  ].join('\n')
  const requests = []
  const translate = q => q.replace('Check the environment.', '检查环境。').replace('Then inspect the result.', '然后检查结果。')
  const out = await translateText(text, q => { requests.push(q); return translate(q) })
  assert.equal(out, translate(text))
  assert.ok(requests.length)
  assert.doesNotMatch(requests.join(' '), /secretValue|more data|PRIVATE KEY/)
})

test('log prefixes and Markdown bullets do not hide the actual progress text', async () => {
  const text = '[INFO] Loading the workspace.\n- Waiting for the next event.\n[WARN] Unexpected token in JSON.'
  const out = await translateText(text, query => query
    .replace('Loading the workspace.', '正在加载工作区。')
    .replace('Waiting for the next event.', '正在等待下一事件。')
    .replace('Unexpected token in', '意外的符号出现在'))
  assert.equal(out, '[INFO] 正在加载工作区。\n- 正在等待下一事件。\n[WARN] 意外的符号出现在 JSON.')
})

test('respects tiny UTF-16 limits and never splits technical spans or non-BMP characters', async () => {
  const text = 'I 😃 need a significant change to \x60super-long-identifier-name\x60.   Then verify it.\n' +
    'Check the build logs. '.repeat(10)
  for (const maxTextChars of [2, 5, 8, 16, 20, 55, 120]) {
    const out = await translateText(text, q => {
      assert.ok(q.length <= maxTextChars)
      assert.ok(q.isWellFormed())
      assert.doesNotMatch(q, /super|identifier/)
      // Tag each translatable slice and check the original text round-trips.
      return q.replace(/[a-zA-Z]+/g, token => token === 'KMP' ? token : '译' + token)
    }, {maxTextChars})
    assert.equal(out.replaceAll('译',''), text)
  }
  await assert.rejects(translateText(text, offline, {maxTextChars: 0}), RangeError)
})

test('missing, reordered, invented or duplicated placeholders fail closed and are never cached', async () => {
  const text = 'Check \x60first\x60 with \x60second\x60 now'
  const cache = new Map()
  for (const reply of ['内容', '<KMP1><KMP0>', '<KMP0><KMP1><KMP2>', '<KMP0><KMP0>', '', null]) {
    await assert.rejects(translateText(text, () => reply, {cache}), /标记|有效文本/)
    assert.equal(cache.size, 0)
  }
  assert.equal(await translateText(text, () => '检查 <KMP0> 和 <KMP1>', {cache}), '检查 \x60first\x60 和 \x60second\x60')
  assert.equal(await translateText('Check \x60new\x60 with \x60other\x60 now', offline, {cache}), '检查 \x60new\x60 和 \x60other\x60')
})

test('does not switch providers or cache late data on error and cancellation', async () => {
  const ctrl = new AbortController()
  const options = { cache:new Map(), maxTextChars: 20, signal:ctrl.signal }
  const text = 'Verify this change with multiple commands.'
  await assert.rejects(translateText(text, () => { throw Error('offline') }, options), /offline/)
  let requests = 0
  await assert.rejects(translateText(text, q => { requests++; ctrl.abort(); return q }, options), {name:'AbortError'})
  assert.equal(requests, 1)
  assert.equal(options.cache.size, 0)
  await assert.rejects(translateText(text, offline, options), {name:'AbortError'})
})

test('translates prose following a command without submitting the command', async () => {
  for(const [prefix,body,zh] of [
    ['npm run build ', 'failed because the script timed out.', '因脚本超时而失败。'],
    ['git status ', 'shows a modified file.', '显示一个已修改的文件。'],
    ['make test ', 'exited successfully.', '已成功退出。'],
    ['> ', "I'll verify the build.", '我会检查构建结果。'],
  ]) {
    const result = await translateText(prefix+body, input => { assert.equal(input, body); return zh })
    assert.equal(result, prefix+zh)
  }
  for(const command of ['npm run build --verbose', 'git commit -m "updated the files"', 'make package', '> git status']) {
    assert.equal(await translateText(command, offline), command)
  }
})

test('distinguishes English verbs from shell tools, protects multilingual paths', async () => {
  for (const source of ['I need to make sure the module exists.', 'I will make a backup.', 'The node version is different.']) {
    const result = await translateText(source, input => { assert.equal(input, source); return '成功。' })
    assert.equal(result, '成功。')
  }
  for (const path of ['src/中文/hello.js', '/home/用户/文件.txt', 'C:\\开发\\项目\\folder']) {
    const result = await translateText('Checking '+path+' before proceeding.', input => {
      assert.equal(input, 'Checking <KMP0> before proceeding.')
      return '检查 <KMP0> 后继续。'
    })
    assert.equal(result, '检查 '+path+' 后继续。')
  }
})

test('rejects English echoes even when one mixed-language line was translated, then permits retry', async () => {
  const cache = new Map()
  const text = '已记录。I will inspect the input.\nNext I will run tests.'
  await assert.rejects(translateText(text, q => q, {cache}), /中文/)
  await assert.rejects(translateText(text, q => q.replace('I will inspect the input.', '我将检查输入。'), {cache}), /中文/)
  assert.equal(cache.size, 0)
  const answer = await translateText(text, () => '我将检查输入。<KMP0>然后运行测试。', {cache})
  assert.equal(answer, '已记录。我将检查输入。\n然后运行测试。')
  assert.equal(cache.size, 1)
})

test('handles escaped markers but checks their order and never sends credential values', async () => {
  const source = 'Read \x60abc\x60 before continuing.'
  for (const marker of ['&lt;KMP0&gt;', '＜KMP 0＞', '< kmp 0 >']) {
    const result = await translateText(source, ()=>'读取 '+marker+' 后继续。')
    assert.equal(result, '读取 \x60abc\x60 后继续。')
  }
  await assert.rejects(translateText(source, ()=>'读取 &lt;KMP1&gt; 后继续。'), /标记/)
  assert.equal(await translateText('The API key is missing.', offline), '缺少 API 密钥。')
  assert.equal(await translateText('The API key is privateValue', offline), 'The API key is privateValue')
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { getAnswer, watchFeed } from '../src/feed.js'

function observable(getSnapshot) {
  const listeners = new Set()
  return {
    getSnapshot, listeners,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    fire() { for (const listener of listeners) listener() },
  }
}

const node = (kind, data) => ({ visibility: 'visible', kind, data })
const text = value => ({ kind: 'text', text: value })
const reasoning = value => ({ kind: 'reasoning', text: value })
const assistant = (step, blocks, messageId, status = 'settled') =>
  node('assistant-step', { status, turn: 7, step, blocks, finalNode: messageId && { messageId } })
const args = record => ({
  has: field => Object.hasOwn(record, field),
  text: field => typeof record[field] === 'string' ? record[field] : undefined,
  value: field => typeof record[field] !== 'string' ? record[field] : undefined,
})

// Model the distinct order/store subscriptions from ui-chat/contract/snapshot.ts.
function host(data, order = Object.keys(data)) {
  const sources = new Map()
  const snapshot = {
    order,
    timeline: { turns: new Map([[7, { steps: [{ step: 1 }, { step: 2 }] }]]) },
    nodes: {
      get: key => data[key],
      source(key) {
        if (!sources.has(key)) sources.set(key, observable(() => data[key]))
        return sources.get(key)
      },
    },
  }
  const target = observable(() => snapshot)
  const session = { sessionId: 's' }
  const ctx = {
    sessions: { binding: id => id === session.sessionId ? session : undefined },
    uiConversation: {
      binding(binding) {
        assert.equal(binding, session)
        return { target(kind) { assert.equal(kind, 'chat'); return target } }
      },
    },
  }
  return { ctx, target, snapshot, sources }
}

for (const version of ['0.1.2-alpha.2', '0.2.0-rc.1', '0.3.0-rc.4', '0.4.0-rc.1']) {
  test(version + ' uses visible order, exact message ID and no raw context', () => {
    const data = {
      hidden: { ...assistant(1, [text('secret')], 'm0'), visibility: 'hidden' },
      private: node('system-prompt', { message: 'context' }),
      user: node('input-message', { text: 'user content' }),
      notInOrder: assistant(1, [text('outside current window')], 'old'),
      b: assistant(2, [reasoning('Reviewing'), text('Answer'), text('More')], 'm2'),
      a: assistant(1, [
        reasoning('<signature>not public</signature>\r\nProgress'),
        text('Next step'), { kind: 'tool-call', argsRaw: 'secret' },
      ], 'm1'),
    }
    const { ctx, snapshot } = host(data, ['a', 'hidden', 'user', 'private', 'b'])
    if (version.startsWith('0.1.2')) delete snapshot.nodes.source
    if (!version.startsWith('0.4')) {
      snapshot.legacy = { nodes: [{ kind: 'user', text: 'legacy user' }] }
      data.b.data.finalNode.timing = { completedTime: 5 }
    }
    let result
    const dispose = watchFeed(ctx, 's', rows => { result = rows })
    assert.deepEqual(result.map(r => r.text), ['Progress', 'Next step', 'Reviewing', 'Answer', 'More'])
    assert.deepEqual(result.filter(r => r.final).map(r => r.text), ['Answer', 'More'])
    assert.equal(new Set(result.map(r => r.id)).size, result.length)
    assert.equal(getAnswer(ctx, 's', 'm2'), 'Answer\n\nMore')
    assert.equal(getAnswer(ctx, 's', 'm1'), 'Next step')
    assert.equal(getAnswer(ctx, 'other', 'm1'), '')
    assert.equal(getAnswer(ctx, 's', 'm0'), '')
    assert.equal(getAnswer(ctx, 's', 'old'), '')
    assert.equal(getAnswer(ctx, 's', 'wrong'), '')
    dispose()
  })
}

for (const version of ['0.0.1-rc.1', '0.1.1-rc.2']) {
  test(version + ' observes the public SessionFace chat store with no uiConversation dependency', async () => {
    const id = version.startsWith('0.0') ? undefined : 'm'
    const data = {
      first: assistant(1, [reasoning('Visible'), text('Status')], null, 'running'),
      tool: node('tool-call', { root: { name: 'bash', callId: 'a1',
        argsRaw: JSON.stringify({ command: 'pnpm test', description: 'Run tests', secret: 'hidden' }) } }),
    }
    const { snapshot } = host(data)
    delete snapshot.nodes.source
    const session = observable(() => ({ sessionId: 'old', chat: snapshot }))
    const ctx = {
      sessions: { binding: sessionId => ({ sessionId, session }) },
      get uiConversation() { throw new Error('not available') },
    }
    let rows
    const dispose = watchFeed(ctx, 'old', next => { rows = next })
    assert.deepEqual(rows.map(r => r.text), ['Visible', 'Status', 'Run tests', 'pnpm test'])
    assert.equal(rows.at(-1).running, true)
    data.tool = node('tool-call', { root: { kind: 'tool-result', callId: 'a1',
      call: { name: 'bash', argsRaw: '{malformed' }, content: [{ type: 'text', text: 'Tests passed' }] } })
    data.last = assistant(2, [text('Done')], id)
    snapshot.order = [...snapshot.order, 'last']
    session.fire()
    await Promise.resolve()
    assert.deepEqual(rows.map(r => r.text), ['Visible', 'Status', 'bash', 'Tests passed', 'Done'])
    assert.equal(rows.at(-1).final, true)
    assert.equal(getAnswer(ctx, 'old', 'm'), id ? 'Done' : '')
    dispose()
    assert.equal(session.listeners.size, 0)
  })
}

test('streaming per-key updates, signature masking, older history, unmount and interruption', async () => {
  const data = { a: assistant(1, [reasoning('<signa')], null, 'running') }
  const { ctx, target, sources, snapshot } = host(data)
  const seen = []
  const dispose = watchFeed(ctx, 's', rows => seen.push(rows))
  assert.deepEqual(seen[0], [])
  data.a.data.blocks[0].text = '<signature>do not display'
  sources.get('a').fire()
  await Promise.resolve()
  assert.deepEqual(seen.at(-1), [])
  data.a.data.blocks[0].text += '</signature>Checking'
  sources.get('a').fire()
  target.fire()
  await Promise.resolve()
  const row = seen.at(-1)[0]
  assert.equal(row.text, 'Checking')
  assert.equal(row.running, true)
  data.a = assistant(1, [reasoning('Checking again'), text('Stopped')], 'mid', 'interrupted')
  data.older = node('turn-error', { message: 'Timed out' })
  snapshot.order = ['older', 'a']
  target.fire()
  await Promise.resolve()
  assert.deepEqual(seen.at(-1).map(r => r.text), ['Timed out', 'Checking again', 'Stopped'])
  assert.equal(seen.at(-1)[1].id, row.id)
  assert.equal(seen.at(-1)[1].running, false)
  assert.equal(getAnswer(ctx, 's', 'mid'), '')
  snapshot.order = ['a']
  target.fire()
  await Promise.resolve()
  assert.equal(sources.get('older').listeners.size, 0)
  const count = seen.length
  sources.get('a').fire()
  dispose()
  dispose()
  await Promise.resolve()
  assert.equal(seen.length, count)
  assert.equal(target.listeners.size, 0)
  assert.equal(sources.get('a').listeners.size, 0)
})

test('pending final answer is protected until a tool or later step appears', async () => {
  const data = { a: assistant(2, [text('First')], null, 'running') }
  const { ctx, target, sources, snapshot } = host(data)
  let rows
  const dispose = watchFeed(ctx, 's', next => { rows = next })
  assert.equal(rows[0].final, true)
  data.a.data.blocks.push({ kind: 'tool-call' })
  sources.get('a').fire()
  await Promise.resolve()
  assert.equal(!!rows[0].final, false)
  data.a = assistant(2, [text('First')], 'm')
  sources.get('a').fire()
  await Promise.resolve()
  assert.equal(rows[0].final, true)
  snapshot.timeline.turns.get(7).steps.push({ step: 3 })
  target.fire()
  await Promise.resolve()
  assert.equal(!!rows[0].final, false)
  dispose()
})

test('commands, nested calls and errors use explicit text fields, not files, raw args, images or AUTH failures', () => {
  const child = {
    callId: '2', kind: 'tool-result', name: 'pwsh', args: args({ command: 'pnpm test', description: 'Run tests' }),
    content: [{ type: 'text', text: 'test failed' }, { type: 'image', text: 'secret' }], isError: true,
  }
  const root = {
    callId: '1', name: 'subagent', phase: 'start', args: args({ task_name: 'Review' }),
    argsRaw: 'secret', subCalls: [child],
  }
  const data = {
    tool: node('tool-call', { root }),
    read: node('tool-call', { root: {
      callId: '3', kind: 'tool-result', name: 'read', args: args({ path: 'demo.txt' }),
      content: [{ type: 'text', text: 'secret' }],
    } }),
    ask: node('tool-call', { root: { callId: '4', phase: 'start', name: 'ask_user_question',
      args: args({ questions: [{ question: 'Which color?' }] }) } }),
    retry: node('model-retry', { current: {
      retryState: 'scheduled', seq: 5, delayMs: 5000, failure: { message: 'Timeout' },
    } }),
    auth: node('turn-error', { code: 'AUTH', message: 'secret' }),
    limit: node('turn-max-tokens', {}),
  }
  const { ctx } = host(data)
  let rows
  const dispose = watchFeed(ctx, 's', next => { rows = next })
  assert.deepEqual(rows.map(r => r.text), [
    'Review', 'Run tests', 'pnpm test', 'test failed', 'demo.txt', 'Which color?', 'Timeout', '认证失败', '已达到单次请求输出上限。',
  ])
  assert.deepEqual(rows.filter(r => r.literal).map(r => r.text), ['pnpm test', 'demo.txt'])
  assert.deepEqual(rows.filter(r => r.toolOutput).map(r => r.text), ['test failed'])
  assert.deepEqual(rows.filter(r => r.running).map(r => r.text), ['Review', 'Which color?', 'Timeout'])
  dispose()
})

test('live tool descriptions and choices are ready before the user answers, excluding replies and plan details', async () => {
  const call = { callId: 'q', phase: 'preparing', name: 'ask_user_question', args: args({
    questions: [{ header: 'Output', question: 'Choose a format', detail: 'private plan',
      options: [{ label: 'Short', description: 'One paragraph' }, { label: 'Long' }] }],
    answers: [{ selected: ['private answer'] }], prompt: 'private prompt',
  }) }
  const data = {
    q: node('tool-call', { root: call }),
    task: node('tool-call', { root: { callId: 't', name: 'team_task_create', phase: 'start',
      args: args({ subject: 'Validate results', description: 'Compare the outputs' }) } }),
    retry: node('model-retry', { current: { retryState: 'scheduled', seq: 7, failure: { message: 'Connection lost' } } }),
  }
  const { ctx, sources } = host(data)
  let rows
  const dispose = watchFeed(ctx, 's', next => { rows = next })
  assert.deepEqual(rows.map(r => r.text), [
    'Output\nChoose a format\nShort — One paragraph\nLong', 'Validate results\nCompare the outputs', 'Connection lost',
  ])
  assert.equal(rows[0].stable, false)
  call.phase = 'start'
  sources.get('q').fire()
  await Promise.resolve()
  assert.ok(rows.every(r => r.stable && r.running))
  dispose()
})

test('workflow phases, member labels and compaction notices exclude underlying sessions and summaries', () => {
  const checkpoint = { kind: 'compaction', text: 'secret conversation', summary: 'private' }
  const { ctx } = host({
    flow: node('workflow-run', { status: 'running', name: 'Project review', phases: [
      { phase: 'Validation', members: [{ label: 'Review tests', status: 'running', childId: 'secret child' }] },
      { phase: null, members: [{ label: 'Read report', status: 'failed' }] },
    ] }),
    pending: node('compaction', { kind: 'compaction-progress', status: 'running' }),
    failed: node('compaction', { kind: 'compaction-progress', status: 'ended', error: 'Summary unavailable' }),
    done: node('manual-compaction', { compaction: checkpoint, command: { outcome: { text: 'secret' } } }),
    error: node('manual-compaction', { command: { outcome: { kind: 'error', text: 'Service interrupted' } } }),
    private: node('context', { content: 'secret context' }),
  })
  let rows
  const dispose = watchFeed(ctx, 's', next => { rows = next })
  assert.deepEqual(rows.map(r => r.text), [
    'Project review', 'Validation', 'Review tests', 'Read report', '正在压缩上下文',
    'Summary unavailable', '压缩已完成', 'Service interrupted',
  ])
  assert.ok(rows[2].running && rows[2].stable)
  assert.match(rows[3].kind, /失败/)
  assert.doesNotMatch(JSON.stringify(rows), /secret|private/)
  dispose()
})

test('known tool names get local labels while their standard input, output and commands stay protected', () => {
  const { ctx } = host({
    wait: node('tool-call', { root: { callId: 'w', name: 'wait_agent', phase: 'start', args: args({}) } }),
    signal: node('tool-call', { root: { callId: 's', name: 'terminal_send', kind: 'tool-result',
      args: args({ data: 'private input' }), content: [{ type: 'text', text: 'private output' }] } }),
    shell: node('tool-call', { root: { callId: 'r', name: 'bash', phase: 'start', args: args({ command: 'npm test' }) } }),
  })
  let rows
  const dispose = watchFeed(ctx, 's', next => { rows = next })
  assert.ok(rows.every(row => row.literal))
  assert.deepEqual(rows.map(r => r.text), ['wait_agent', 'terminal_send', 'npm test'])
  assert.deepEqual(rows.map(r => r.localZh), ['等待智能体', '发送终端输入', undefined])
  dispose()
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { createStore } from '../src/store.js'

// No browser profile, network or installed DSH is used by these tests. Exercise
// the actual Chat reader, translation queue and storage adapter as a unit.
function browser(t) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const db = new Map()
  const storage = {
    getItem: k => db.get(k) ?? null,
    setItem(k, value) { db.set(k, String(value)) },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
  return storage
}

function step(text, status = 'settled') {
  return { kind: 'assistant-step', visibility: 'visible', data: {
    turn: 1, step: 1, status, blocks: [{ kind: 'reasoning', text }],
  } }
}

function session(t, { id = 's', workspace = 'w', translate, explain, input, host } = {}) {
  const subscribers = new Set()
  const calls = []
  const snapshot = {
    order: [], nodes: new Map(),
    timeline: { turns: new Map([[1, { steps: [{ step: 1 }] }]]) },
  }
  const chat = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      subscribers.add(listener)
      return () => subscribers.delete(listener)
    },
  }
  const ctx = {
    sessions: { binding: sessionId => ({ sessionId, session: host }) },
    uiConversation: { binding: () => ({ target: () => chat }) },
  }
  const remote = () => ({
    async translate(raw, signal) {
      const request = JSON.parse(raw)
      calls.push({ ...request, signal })
      if (translate) return translate(request, signal)
      return { ok: true, value: '译文 ' + request.text }
    },
    async *explain(raw, signal) {
      const request = JSON.parse(raw)
      calls.push({ ...request, signal })
      if (explain) yield* explain(request, signal)
      else yield JSON.stringify({ text: '示例回答' })
    },
  })
  const api = createStore({ ctx, id, workspace, model: 'sample', remote, render: s => s, input })
  const detach = api.attach()
  t.after(() => { detach(); api.dispose() })
  async function publish(nodes) {
    snapshot.order = Object.keys(nodes)
    snapshot.nodes = new Map(Object.entries(nodes))
    for (const notify of subscribers) notify()
    await tick()
  }
  return { api, calls, publish, subscribers, state: api.getSnapshot }
}

test('translation requires opt-in, pauses immediately and catches up without resending cached phrases', async t => {
  browser(t)
  const { api, calls, publish, state } = session(t)
  const rows = { first: step('Reviewing the current selection.') }
  await publish(rows)
  assert.equal(calls.length, 0)
  api.configure({ enabled: true })
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].provider, 'bing')
  assert.equal(state().rows[0].zh, '译文 Reviewing the current selection.')
  api.configure({ enabled: false })
  rows.more = step('Checking the request order.')
  await publish(rows)
  assert.equal(calls.length, 1)
  assert.equal(state().rows[1].zh, undefined)
  api.configure({ enabled: true })
  await tick()
  assert.equal(calls.length, 2)
  assert.ok(state().rows.every(r => r.zh))
  api.configure({ provider: 'google' })
  await tick()
  assert.deepEqual(calls.map(c => c.provider), ['bing', 'bing', 'google', 'google'])
})

test('technical literals and sensitive lines stay local, tool output and final answers require separate opt-in', async t => {
  browser(t)
  const { api, calls, publish, state } = session(t)
  api.configure({ enabled: true })
  const rows = {
    fixed: step('Running tests'),
    sensitive: step('Authorization: Bearer secretaccessvalue'),
    tool: { visibility: 'visible', kind: 'tool-call', data: { root: {
      kind: 'tool-result', name: 'bash', callId: 'shell',
      argsRaw: JSON.stringify({ command: 'privateCommand --private value' }),
      content: [{ type: 'text', text: 'Output requiring translation.' }],
    } } },
    end: { visibility: 'visible', kind: 'assistant-step', data: {
      status: 'settled', turn: 1, step: 1, finalNode: { messageId: 'z' },
      blocks: [{ kind: 'text', text: 'The final answer.' }],
    } },
  }
  await publish(rows)
  assert.equal(calls.length, 0)
  assert.equal(state().rows.find(r => r.text === 'Running tests').zh, '正在运行测试')
  api.configure({ includeFinal: true })
  await tick()
  assert.deepEqual(calls.map(c => c.text), ['The final answer.'])
  api.configure({ includeTools: true })
  await tick()
  assert.deepEqual(calls.map(c => c.text), ['The final answer.', 'Output requiring translation.'])
  assert.doesNotMatch(JSON.stringify(calls), /privateCommand|secretaccessvalue/)
})

test('simultaneous repeated text and reloaded history share translations, retries preserve the original', async t => {
  browser(t)
  let fail = true
  const { api, calls, publish, state } = session(t, {
    translate: async request => fail ? { ok: false } : { ok: true, value: '完成 ' + request.text },
  })
  api.configure({ enabled: true })
  const original = 'Validating the configuration.'
  await publish({ a: step(original) })
  assert.equal(calls.length, 1)
  const failed = state().rows[0]
  assert.equal(failed.text, original)
  assert.match(failed.error, /失败/)
  fail = false
  api.retry(failed.id)
  await tick()
  assert.equal(calls.length, 2)
  assert.equal(state().rows[0].zh, '完成 ' + original)
  await publish({ again: step(original), b: step('A repeated step.'), c: step('A repeated step.') })
  assert.equal(calls.length, 3)
  assert.equal(state().rows[1].zh, state().rows[2].zh)
  assert.ok(state().rows.every(r => r.zh))
})

test('stream boundaries hold unfinished sentences and unterminated code fences', async t => {
  browser(t)
  const { api, publish, calls } = session(t)
  api.configure({ enabled: true })
  await publish({ a: step('Inspecting the', 'running') })
  assert.equal(calls.length, 0)
  await publish({ a: step('Inspecting the action. Next part', 'running') })
  assert.deepEqual(calls.map(c => c.text), ['Inspecting the action.'])
  await publish({ a: step('Inspecting the action. Next part\n~~~js\nsecretFunction();', 'running') })
  assert.equal(calls.length, 1)
  await publish({ a: step('Inspecting the action. Next part\n~~~js\nsecretFunction();\n~~~') })
  assert.doesNotMatch(JSON.stringify(calls), /secretFunction/)
})

test('a settled row translates the remaining tail even after its first sentence was already translated', async t => {
  browser(t)
  const { api, publish, state, calls } = session(t)
  api.configure({ enabled: true })
  await publish({ a: step('First sentence. Next', 'running') })
  assert.match(state().rows[0].zh, /First sentence\./)
  await publish({ a: step('First sentence. Next step.') })
  assert.match(state().rows[0].zh, /Next step\./)
  assert.deepEqual(calls.map(c=>c.text),['First sentence.','Next step.'])
  assert.equal(state().rows[0].running, false)
})

test('sealed running actions translate without waiting for punctuation, labels stay local',async t=>{
  browser(t)
  const {api,publish,state,calls}=session(t)
  api.configure({enabled:true})
  const call=(name,phase,args)=>({visibility:'visible',kind:'tool-call',data:{root:{name,phase,callId:name,argsRaw:JSON.stringify(args)}}})
  await publish({a:call('bash','preparing',{description:'Verify inventory counts'})})
  assert.equal(calls.length,0)
  await publish({a:call('bash','start',{description:'Verify inventory counts'}),b:call('wait_agent','start',{})})
  assert.deepEqual(calls.map(row=>row.text),['Verify inventory counts'])
  assert.equal(state().rows[0].running,true)
  assert.equal(state().rows[1].zh,'等待智能体')
})

test('older pages load on request in original order and concurrent clicks only start one read', async t => {
  browser(t)
  const gate = Promise.withResolvers()
  const listeners = new Set()
  let items = { current: step('Current step.') }
  let snapshot = { hasMore: true }, pages = 0
  const host = {
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    async loadOlder(options) {
      assert.equal(options.deferConsumption, false)
      ++pages
      await gate.promise
      snapshot = { hasMore: pages < 2 }
      for (const update of listeners) update()
      items = { ['page' + pages]: step('Older page ' + pages + '.'), ...items }
      await store.publish(items)
    },
  }
  const store = session(t, { host })
  await store.publish(items)
  assert.equal(store.state().historyAvailable, true)
  assert.equal(pages, 0)
  const pending = store.api.loadHistory()
  assert.equal(store.state().loadingHistory, true)
  await store.api.loadHistory()
  assert.equal(pages, 1)
  gate.resolve()
  await pending
  assert.equal(pages, 2)
  assert.equal(store.state().loadingHistory, false)
  assert.equal(store.state().historyAvailable, false)
  assert.deepEqual(store.state().rows.map(r => r.text), ['Older page 2.', 'Older page 1.', 'Current step.'])
  assert.equal(store.calls.length, 0)
  store.api.dispose()
  assert.equal(listeners.size, 0)
})

test('auto-start preferences are explicit, shared by new sessions and reversible', async t => {
  browser(t)
  const first = session(t)
  first.api.configure({ provider: 'google', enabled: true })
  const second = session(t, { id: 's2' })
  assert.equal(second.state().enabled, false)
  first.api.configure({ auto: true, enabled: true })
  const third = session(t, { id: 's3' })
  assert.equal(third.state().enabled, true)
  await third.publish({ active: step('Check session settings.') })
  assert.deepEqual(third.calls.map(c => [c.sessionId, c.provider]), [['s3', 'google']])
  third.api.configure({ auto: false, enabled: false })
  const fourth = session(t, { id: 's4' })
  assert.equal(fourth.state().enabled, false)
})

test('late responses after provider change or pause cannot overwrite the active session', async t => {
  browser(t)
  const old = Promise.withResolvers()
  const paused = Promise.withResolvers()
  const { api, publish, calls, state } = session(t, {
    translate: request => request.provider === 'bing' ? old.promise :
      request.provider === 'model' ? paused.promise : { ok: true, value: '新结果' },
  })
  api.configure({ enabled: true })
  await publish({ a: step('Testing provider changes.') })
  assert.equal(calls.length, 1)
  api.configure({ provider: 'google' })
  assert.ok(calls[0].signal.aborted)
  old.resolve({ ok: true, value: '旧结果' })
  await tick()
  assert.equal(state().rows[0].zh, '新结果')
  api.configure({ provider: 'model' })
  await tick()
  api.configure({ enabled: false })
  assert.ok(calls.at(-1).signal.aborted)
  paused.resolve({ ok: true, value: '迟到结果' })
  await tick()
  assert.equal(state().rows[0].zh, undefined)
  assert.equal(state().rows[0].busy, false)
})

test('stores with identical row keys keep session-specific requests, results and subscriptions independent', async t => {
  browser(t)
  const translate = req => ({ ok: true, value: '译文 ' + req.sessionId })
  const a = session(t, { id: 'sA', translate })
  const b = session(t, { id: 'sB', translate })
  a.api.configure({ enabled: true })
  b.api.configure({ enabled: true })
  await Promise.all([a.publish({ same: step('A sentence.') }), b.publish({ same: step('A sentence.') })])
  assert.equal(a.state().rows[0].zh, '译文 sA')
  assert.equal(b.state().rows[0].zh, '译文 sB')
  a.api.dispose()
  assert.equal(a.subscribers.size, 0)
  await a.publish({ other: step('This store is detached.') })
  assert.equal(a.calls.length, 1)
  assert.equal(b.subscribers.size, 1)
})

test('card edits, duplicates and review data stay in the same workspace, no translator or model calls', async t => {
  const storage = browser(t)
  const first = session(t, { workspace: 'book' })
  const card = { q: '  为什么？  ', a: '因为响应乱序。', source: '对话摘录' }
  first.api.editCard(card)
  first.api.saveCard(card)
  first.api.saveCard(card)
  assert.equal(first.state().cards.length, 1)
  assert.equal(first.state().draftCard, null)
  assert.match(first.state().notice, /未重复/)
  const same = session(t, { id: 'next', workspace: 'book' })
  const other = session(t, { workspace: 'other' })
  const original = same.state().cards[0]
  assert.equal(original.q, '为什么？')
  assert.equal(original.a, card.a)
  assert.equal(other.state().cards.length, 0)
  same.api.saveCard({ ...original, a: '新版答案' })
  assert.equal(same.state().cards[0].created, original.created)
  assert.equal(same.state().cards[0].a, '新版答案')
  same.api.deleteCard(original.id)
  assert.equal(same.state().cards.length, 0)
  first.api.editCard(original)
  first.api.saveCard(original)
  assert.match(first.state().notice, /已被删除/)
  first.api.editCard(card)
  storage.setItem = () => { throw new Error('quota') }
  first.api.saveCard(card)
  assert.deepEqual(first.state().draftCard, card)
  assert.match(first.state().notice, /草稿已保留/)
  assert.equal(first.calls.length + same.calls.length + other.calls.length, 0)
})

test('cancelling a streamed explanation suppresses late chunks while a fresh question and draft remain valid', async t => {
  browser(t)
  const gate = Promise.withResolvers()
  const draft = []
  const { api, state, calls } = session(t, {
    input: () => ({ insertQuote: text => draft.push(text) }),
    async *explain(req) {
      if (req.text.includes('让它停下')) {
        yield JSON.stringify({ text: '一部分' })
        await gate.promise
        yield JSON.stringify({ text: '过期内容' })
      } else {
        yield JSON.stringify({ text: '新' })
        yield JSON.stringify({ text: '回答' })
      }
    },
  })
  const earlier = api.ask('让它停下')
  await tick()
  assert.equal(state().conversation[0].a, '一部分')
  assert.equal(state().asking, true)
  api.cancel()
  assert.equal(calls[0].signal.aborted, true)
  await api.explain('新选区')
  gate.resolve()
  await earlier
  assert.equal(state().conversation.length, 1)
  assert.equal(state().conversation[0].a, '新回答')
  assert.equal(state().asking, false)
  assert.doesNotMatch(calls[1].text, /一部分|让它停下/)
  await api.ask('再深入一点')
  assert.match(calls[2].text, /新回答/)
  await api.toDraft('引用上一段')
  assert.deepEqual(draft, ['引用上一段'])
  assert.equal(calls.length, 3)
})

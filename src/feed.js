// Read only projected Chat rows in published order across DSH releases,
// never raw session events, the DOM, the input draft or other sessions.
function chatTarget(ctx, sessionId) {
  if (!sessionId) return
  const binding = ctx.sessions.binding(sessionId)
  if (!binding || binding.sessionId !== sessionId) return
  // Early 0.0.x–0.1.x integrated Chat directly into SessionFace. Newer
  // versions split out uiConversation and 0.4 removed the legacy slice.
  const session = binding.session
  if (session?.getSnapshot?.()?.chat) {
    return {
      getSnapshot: () => session.getSnapshot().chat,
      subscribe: listener => session.subscribe(listener),
    }
  }
  return ctx.uiConversation?.binding(binding).target('chat')
}

function prose(value) {
  return typeof value === 'string' && value.trim() ? value : ''
}

// Match the host's reasoning-text.ts display rule. In particular, a provider
// signature may arrive in fragments and must never reach the translator.
function displayedReasoning(value) {
  const text = prose(value)
  const head = '<signature>'
  if (head.startsWith(text)) return ''
  if (!text.startsWith(head)) return text
  const end = text.indexOf('</signature>', head.length)
  return end === -1 ? '' : text.slice(end + 12).replace(/^[\r\n]+/, '')
}

function assistantRows(data, final, emit) {
  const blocks = data.blocks
  if (!Array.isArray(blocks)) return
  const messageId = data.status === 'settled' && data.finalNode?.messageId
  for (const [index, block] of blocks.entries()) {
    const running = data.status === 'running' && index === blocks.length - 1
    if (block?.kind === 'reasoning') {
      emit('block:' + index, '思考', displayedReasoning(block.text), running)
    } else if (block?.kind === 'text') {
      const kind = data.status === 'interrupted' ? '已中断' : final ? '最终回答' : '阶段回复'
      emit('block:' + index, kind, block.text, running, {
        ...(final ? { final: true } : {}),
        ...(messageId ? { messageId } : {}),
      })
    }
  }
}

const toolLabels = new Map(Object.entries({
  read: '读取文件', read_image: '读取图片', write: '写入文件', edit: '编辑文件',
  grep: '搜索内容', glob: '查找文件', apply_patch: '应用补丁',
  bash: '运行命令', pwsh: '运行命令', exec_command: '运行命令', write_stdin: '终端输入',
  run_code: '运行代码', cua_run_code: '运行代码', web_search: '网上搜索', web_fetch: '读取网页',
  ask_user_question: '等待用户回答', request_user_input: '等待用户输入',
  todo_write: '任务计划', create_goal: '设定目标', update_goal: '更新目标', get_goal: '查询目标',
  terminal_open: '打开终端', terminal_read: '读取终端', terminal_send: '发送终端输入',
  terminal_list: '列出终端', terminal_signal: '向终端发送信号', terminal_close: '关闭终端',
  job_list: '列出后台任务', job_output: '查看后台任务输出', job_kill: '停止后台任务',
  list_agents: '列出智能体', list_subagent_models: '查询子智能体模型', wait_agent: '等待智能体',
  send_message: '发送智能体消息', session_send_message: '发送会话消息', interrupt_agent: '中断智能体',
  spawn_teammate: '启动团队成员', team_task_create: '创建团队任务', team_task_update: '更新团队任务',
  team_task_get: '查看团队任务', team_task_list: '列出团队任务', workflow: '运行工作流',
  schedule_create: '创建定时任务', schedule_list: '列出定时任务', schedule_view: '查看定时任务',
  schedule_edit: '编辑定时任务', schedule_update: '更新定时任务', schedule_delete: '删除定时任务',
  session_event_read: '读取会话事件', session_event_search: '搜索会话事件', session_event_trace: '追踪会话事件',
  session_search: '搜索会话', session_trace: '追踪会话', exit_plan_mode: '提交计划', lsp: '查询语言服务',
}))

// Before the lazy ToolArgs reader, Chat's tool cards had a JSON argument
// string only. Expose the same limited field reads on both representations.
function viewArguments(tool) {
  if (typeof tool.args?.text === 'function') return tool.args
  const raw = tool.call?.argsRaw ?? tool.argsRaw
  if (typeof raw !== 'string' || raw.length > 1024 * 1024) return
  let obj
  try { obj = JSON.parse(raw) } catch { return }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return
  return {
    has: key => Object.hasOwn(obj, key),
    text: key => prose(obj[key]),
    value: key => obj[key],
  }
}

function toolDetails(args, name) {
  if (typeof args?.has !== 'function') return []
  const details = []
  for (const field of ['title', 'description', 'objective', 'task_name', 'question', 'questions', 'message', 'status']) {
    if (!args.has(field)) continue
    const value = field === 'questions' ? args.value(field) : args.text(field)
    if (field === 'questions' && Array.isArray(value)) {
      for (const question of value) {
        if (!prose(question?.question)) continue
        if (prose(question.header)) details.push(question.header)
        details.push(question.question)
        // Expose only the choices shown before answering. Never a reply,
        // selected value, free-text draft or the plan document in detail.
        if (!Array.isArray(question.options)) continue
        for (const option of question.options) {
          if (!prose(option?.label)) continue
          details.push([option.label, prose(option.description)].filter(Boolean).join(' — '))
        }
      }
    } else if (prose(value)) details.push(value)
  }
  if (name === 'team_task_create' || name === 'team_task_update') {
    const subject = args.text('subject')
    if (prose(subject)) details.unshift(subject)
  }
  return [...new Set(details)]
}

function toolRows(root, emit) {
  const seen = new Set()
  function visit(tool, depth) {
    if (!tool || !tool.callId || seen.has(tool.callId) || depth >= 256) return
    seen.add(tool.callId)
    const name = prose(tool.name) || prose(tool.call?.name)
    const label = /^subagent(?:_|$)/.test(name) ? '子任务' : toolLabels.get(name) || '工具调用'
    const running = tool.phase === 'preparing' || tool.phase === 'start' ||
      (tool.kind == null && tool.phase == null && !!name)
    if (!running && tool.kind !== 'tool-result') return
    const kind = (depth ? '子调用 · ' : '') + label
    const id = 'tool:' + tool.callId
    const args = viewArguments(tool)
    const details = toolDetails(args, name)
    if (name === 'todo_write' && args?.has?.('todos')) {
      const todos = args.value('todos')
      if (Array.isArray(todos)) {
        for (const todo of todos) if (prose(todo?.content)) details.push(todo.content)
      }
    }
    // The tool may run for minutes after the argument text is complete.
    // Its question or description need not end with punctuation.
    if (details.length) emit(id + ':info', kind, details.join('\n'), running, {
      stable: tool.phase !== 'preparing' || args.isSealed === true,
    })
    // Commands and file names are literal, never sent for machine translation.
    let literal = ''
    for (const field of ['command', 'cmd', 'file_path', 'path', 'url']) {
      if (!args?.has?.(field)) continue
      literal = prose(args.text(field))
      if (literal) break
    }
    if (literal || !details.length) {
      const localZh = !literal && label !== '工具调用' ? label : undefined
      emit(id + ':action', kind, literal || name || '工具', running, { literal: true, localZh })
    }
    for (const child of tool.subCalls || []) visit(child, depth + 1)
    if (running) return
    const failure = tool.error
    const result = tool.isError ? '工具失败' : '工具结果'
    if (failure) emit(id + ':error', result, failureText(failure), false)
    // File/search/web payloads are source material, not progress. Only expose
    // text outputs of commands, delegated tasks and failed calls. The consumer
    // can require separate consent before translating these larger payloads.
    if (!tool.isError && !['运行命令', '运行代码', '终端输入', '子任务', '任务计划'].includes(label)) return
    for (const [i, block] of (tool.content || []).entries()) {
      if (block?.type === 'text' && failure?.code !== 'AUTH') {
        emit(id + ':output:' + i, result, block.text, false, { toolOutput: true })
      }
    }
  }
  visit(root, 0)
}

function failureText(failure) {
  if (failure?.code === 'AUTH') return '认证失败'
  return [prose(failure?.code), prose(failure?.message) || prose(failure?.reason)].filter(Boolean).join(' · ')
}

const workflowStatuses = new Map(Object.entries({
  running: '进行中', completed: '已完成', failed: '失败', interrupted: '已中断', cancelled: '已取消',
}))

function workflowRows(data, emit) {
  // Read the labels on this workflow card, never the child sessions or their IDs.
  function label(id, kind, value, status) {
    const state = workflowStatuses.get(status)
    emit(id, state ? kind + ' · ' + state : kind, value, status === 'running', { stable: true })
  }
  label('workflow', '工作流', data.name, data.status)
  if (!Array.isArray(data.phases)) return
  for (const [index, phase] of data.phases.entries()) {
    label('phase:' + index, '工作阶段', phase?.phase)
    if (!Array.isArray(phase?.members)) continue
    for (const [i, member] of phase.members.entries()) {
      label('member:' + index + ':' + i, '协作任务', member?.label, member?.status)
    }
  }
}

function compactionRows(data, emit) {
  // A checkpoint may contain the entire conversation summary. Only expose
  // the same lifecycle notices and errors as the progress line.
  if (data.kind === 'compaction-progress') {
    if (data.status === 'running') return emit('status', '上下文压缩', '正在压缩上下文', true, { stable: true })
    if (data.status === 'interrupted') return emit('status', '上下文压缩', '压缩已中断')
    if (prose(data.error)) return emit('status', '上下文压缩失败', data.error)
  }
  if (data.kind === 'compaction' || data.status === 'ended') emit('status', '上下文压缩', '压缩已完成')
}

function project(key, node, final) {
  const rows = []
  function emit(part, kind, text, running = false, extras) {
    if (prose(text)) rows.push({ id: key + ':' + part, kind, text, running, ...extras })
  }
  const data = node.data
  switch (node.kind) {
    case 'assistant-step':
      assistantRows(data, final, emit)
      break
    case 'tool-call':
      toolRows(data.root, emit)
      break
    case 'workflow-run':
      workflowRows(data, emit)
      break
    case 'compaction':
      compactionRows(data, emit)
      break
    case 'manual-compaction':
      if (data.command?.outcome?.kind === 'error') {
        emit('status', '上下文压缩失败', data.command.outcome.text)
      } else if (data.compaction) {
        compactionRows(data.compaction, emit)
      } else if (data.command?.outcome === null) {
        emit('status', '上下文压缩', '正在压缩上下文', true, { stable: true })
      }
      break
    case 'turn-error':
      emit('failure', '任务异常', failureText(data))
      break
    case 'turn-max-tokens':
      emit('limit', '任务中断', '已达到单次请求输出上限。')
      break
    case 'model-retry':
      for (const item of data.attempts || [data.current]) {
        if (!item) continue
        const active = item.retryState === 'scheduled' || (item.seq === data.current?.seq && data.inFlight)
        const status = item.retryState === 'scheduled' ? '等待重试' : item.retryState === 'cancelled' ? '重试已取消' : '重试'
        const delay = item.retryState === 'scheduled' && Number.isFinite(item.delayMs) ? ' · ' + item.delayMs / 1000 + ' 秒' : ''
        emit('retry:' + item.seq, status + delay, failureText(item.failure) || status, !!active, { stable: true })
      }
      break
    case 'command':
      if (data.name !== 'permission') emit('command', data.outcome?.kind === 'error' ? '命令失败' : '命令结果', data.outcome?.text)
      break
  }
  return rows
}

// The most recent text-only step can still turn into a tool call. Reserve it
// as a possible final answer until the host publishes that call or a later step.
function isAnswer(node, timeline) {
  const data = node.data
  if (node.kind !== 'assistant-step' || data.status === 'interrupted' ||
    data.blocks?.some(block => block?.kind === 'tool-call')) return false
  const turn = timeline?.turns?.get(data.turn) || node.location?.turn
  const last = turn?.steps?.at(-1)
  if (last) return last.step === data.step
  return turn?.data?.get('turn-process')?.answerStep === data.step
}

/**
 * Subscribe to ordered rows plus the per-key updates used for streaming deltas.
 * Include an initial synchronous snapshot. Dispose on pane/session unmount.
 */
export function watchFeed(ctx, sessionId, callback) {
  const target = chatTarget(ctx, sessionId)
  if (!target) {
    callback([])
    return () => {}
  }
  const subscriptions = new Map()
  let closed = false
  let pending = false
  let previous
  function schedule() {
    if (closed || pending) return
    pending = true
    queueMicrotask(publish)
  }
  function publish() {
    pending = false
    if (closed) return
    const snapshot = target.getSnapshot()
    const keys = new Set(snapshot?.order || [])
    const rows = []
    for (const [key, entry] of subscriptions) {
      if (!keys.has(key) || entry.store !== snapshot.nodes) {
        entry.unsubscribe()
        subscriptions.delete(key)
      }
    }
    for (const key of keys) {
      const store = snapshot.nodes
      let entry = subscriptions.get(key)
      if (!entry) {
        entry = { store }
        // Older Chat stores only signal updates through the parent target.
        entry.unsubscribe = store.source?.(key).subscribe(() => {
          entry.dirty = true
          schedule()
        }) ?? (() => {})
        subscriptions.set(key, entry)
      }
      const node = store.get(key)
      if (!node?.data || node.visibility !== 'visible') continue
      const final = isAnswer(node, snapshot.timeline)
      if (entry.node !== node || entry.dirty || entry.final !== final || !store.source) {
        entry.rows = project(key, node, final)
        entry.node = node
        entry.dirty = false
        entry.final = final
      }
      for (const row of entry.rows) rows.push(row)
    }
    if (previous && previous.length === rows.length && rows.every((row, i) => row === previous[i])) return
    previous = rows
    callback(rows)
  }
  const unsubscribe = target.subscribe(schedule)
  function dispose() {
    if (closed) return
    closed = true
    unsubscribe()
    for (const entry of subscriptions.values()) entry.unsubscribe()
    subscriptions.clear()
  }
  try {
    publish()
  } catch (error) {
    dispose()
    throw error
  }
  return dispose
}

/** Resolve this exact visible, settled reply, without reasoning or tool calls. */
export function getAnswer(ctx, sessionId, messageId) {
  if (!messageId) return ''
  const snapshot = chatTarget(ctx, sessionId)?.getSnapshot()
  for (const key of snapshot?.order || []) {
    const node = snapshot.nodes.get(key)
    if (node?.kind !== 'assistant-step' || node.visibility !== 'visible') continue
    const data = node.data
    if (data?.status !== 'settled' || data.finalNode?.messageId !== messageId) continue
    return data.blocks.filter(b => b?.kind === 'text' && prose(b.text)).map(b => b.text).join('\n\n')
  }
  return ''
}

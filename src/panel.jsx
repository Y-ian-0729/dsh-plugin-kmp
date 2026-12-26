import React from 'react'

// A dock tab can be remounted while its session and pending card still exist.
// Keep unsaved edits only for the lifetime of those objects.
const cardDrafts = new WeakMap()
const questionDrafts = new WeakMap()

const icons = {
  book: 'M3 5q5-2 9 1 4-3 9-1v14q-5-2-9 1-4-3-9-1ZM12 6v14M6 10h3m6 0h3',
  settings: 'M3 6h7m4 0h7M3 18h10m4 0h4M3 12h2m4 0h12M10 4v4h4V4zM5 10v4h4v-4zm8 6v4h4v-4z',
  copy: 'M8 8h12v13H8zM5 16H3V3h12v2',
  save: 'M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4Z',
  explain: 'M9 18v-1c0-3-4-4-4-9a7 7 0 0 1 14 0c0 5-4 6-4 9v1ZM10 21h4',
  cards: 'M6 7h15v14H6zM3 17V3h14M10 12h7m-7 4h4',
  process: 'M3 6h2m4 0h12M3 12h2m4 0h12M3 18h2m4 0h12',
  image: 'M3 3h18v18H3zM3 17l5-5 4 4 4-5 5 6M14 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  send: 'M5 11l7-7 7 7M12 4v16',
  plus: 'M5 12h14M12 5v14',
  cancel: 'M6 6l12 12M18 6 6 18',
  back: 'M19 12H5m6-6-6 6 6 6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
}

function Icon({name}) {
  return <svg className="kmph-ico" aria-hidden="true" viewBox="0 0 24 24">
    <path d={icons[name]} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}

function Action({icon, label, children, className='', ...props}) {
  return <button type="button" className={'kmph-btn ' + className} aria-label={label} title={label} {...props}>
    {icon && <Icon name={icon}/>}{children}
  </button>
}

function Empty({icon, title, children}) {
  return <div className="kmph-empty"><Icon name={icon}/><strong>{title}</strong><span>{children}</span></div>
}

function useFollowLatest(visible, data, count) {
  const ref = React.useRef(null)
  const pinned = React.useRef(true)
  const [away, setAway] = React.useState(false)
  function move() {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
    pinned.current = true
    setAway(false)
  }
  function check() {
    const el = ref.current
    if (!visible || !el?.clientHeight) return
    pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
    setAway(!pinned.current)
  }
  React.useLayoutEffect(() => {
    if (visible && pinned.current) move()
  }, [visible, data, count])
  return {ref, check, away, move}
}

const providers = {bing:'Bing', google:'Google', model:'会话模型'}

function Options({api, state, close}) {
  const [provider, select] = React.useState(state.provider || 'bing')
  const [includeFinal, include] = React.useState(state.includeFinal)
  const [includeTools, allowTools] = React.useState(!!state.includeTools)
  const [auto, remember] = React.useState(state.auto)
  const remote = provider === 'model' ? (state.model || '当前会话模型') : providers[provider]
  function submit() {
    api.configure({provider, enabled:true, includeFinal, includeTools, auto})
    close()
  }
  return <div className="kmph-options">
    <label className="kmph-label">翻译服务
      <select value={provider} onChange={e=>{select(e.target.value);allowTools(false)}}>
        {Object.entries(providers).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
    </label>
    <label className="kmph-check"><input type="checkbox" checked={includeFinal} onChange={e=>include(e.target.checked)}/>同时翻译最终回答</label>
    <label className="kmph-check"><input type="checkbox" checked={includeTools} onChange={e=>allowTools(e.target.checked)}/>允许将工具输出发给 {remote} 翻译</label>
    <div className="kmph-help">工具输出可能含敏感日志、凭据或文件内容。未授权时只显示其原文。</div>
    <label className="kmph-check"><input type="checkbox" checked={auto} onChange={e=>remember(e.target.checked)}/>新会话也自动开启</label>
    <div className="kmph-help">开启后，已加载及新增的待译文字会发送给 {remote}，可能含私有代码。服务商可能留存内容{provider==='model'?'并按用量计费':''}。KMP 仅在内存中缓存翻译。</div>
    <div className="kmph-row">
      <Action className="kmph-primary" onClick={submit}>{state.enabled?'确认更改':'确认开启'}</Action>
      {state.auto && !state.enabled && <Action onClick={()=>{api.configure({auto:false});close()}}>关闭新会话自动翻译</Action>}
      <Action onClick={close}>取消</Action>
    </div>
  </div>
}

function selectedWithin(el, fallback) {
  const selected = el?.ownerDocument.getSelection()
  if (el && selected && el.contains(selected.anchorNode) && el.contains(selected.focusNode)) {
    return selected.toString().trim() || fallback
  }
  return fallback
}

const Step = React.memo(function Step({row, mode, api, enabled, protectedOutput}) {
  const [peek, setPeek] = React.useState(false)
  const [full, setFull] = React.useState(false)
  const body = React.useRef(null)
  const different = !protectedOutput && row.zh && row.zh !== row.text
  const showSource = different && (mode==='both' || peek)
  const tail = row.translatedPrefix && row.text.startsWith(row.translatedPrefix)
    ? row.text.slice(row.translatedPrefix.length) : ''
  const first = mode==='en' || !different ? row.text : row.zh + tail
  const second = mode==='en' ? row.zh : row.text
  const isLong = text=>text.length>640 || text.split('\n', 12).length>11
  const long = isLong(first) || (showSource && isLong(second))
  const display = text => !full && isLong(text) ? text.slice(0, 640).split('\n', 11).join('\n')+'…' : text
  const open = () => api.explain(selectedWithin(body.current, first))
  return <li className={'kmph-item'+(row.running?' kmph-live':'')+(row.error?' kmph-failed':'')}>
    <div className="kmph-row kmph-spread">
      <strong>{row.kind}</strong>
      <span>{protectedOutput?'仅原文 · 工具输出':row.busy?'翻译中…':row.running?'进行中':!row.zh && !row.error && !enabled?'原文':''}</span>
    </div>
    <div ref={body}>
      <div className="kmph-text">{display(first)}</div>
      {showSource && <div className="kmph-text kmph-quote">{display(second)}</div>}
    </div>
    {row.error && <div className="kmph-error">{row.error}</div>}
    <div className="kmph-row kmph-tools">
      {long && <Action onClick={()=>setFull(!full)} aria-expanded={full}>{full?'收起':'展开全文'}</Action>}
      {different && mode!=='both' && <Action onClick={()=>setPeek(!peek)} aria-expanded={peek}>{peek?'收起对照':mode==='zh'?'原文':'中文'}</Action>}
      {row.error && enabled && !protectedOutput && <Action disabled={row.busy} onClick={()=>api.retry(row.id)}>重试</Action>}
      {!row.toolOutput && <Action icon="explain" onMouseDown={e=>e.preventDefault()} onClick={open}>讲一下</Action>}
      <Action icon="copy" label="复制原文" onClick={()=>api.copy(row.text)}/>
    </div>
  </li>
}, (a,b) => a.api===b.api && a.mode===b.mode && a.enabled===b.enabled && a.protectedOutput===b.protectedOutput &&
  ['text','zh','kind','error','running','busy','toolOutput','translatedPrefix'].every(k=>a.row[k]===b.row[k]))

function Process({api, state, active}) {
  const [mode, setMode] = React.useState('zh')
  const [editing, edit] = React.useState(false)
  const [amount, show] = React.useState(80)
  const rows = React.useMemo(()=>state.rows.filter(r=>(!r.final || state.includeFinal) && r.text),[state.rows,state.includeFinal])
  const failures = rows.filter(r=>r.error).length
  const pending = rows.filter(r=>(!r.zh || r.pending) && !r.error && (!r.toolOutput || state.includeTools)).length
  const scroll = useFollowLatest(active && !editing, rows, mode)
  const more = React.useRef(null)
  React.useLayoutEffect(()=>{
    if(more.current!==null && scroll.ref.current){
      const el = scroll.ref.current
      el.scrollTop = el.scrollHeight - more.current
      more.current = null
    }
  },[amount])
  function loadMore(){
    const el = scroll.ref.current
    more.current = el.scrollHeight-el.scrollTop
    show(n=>n+80)
  }
  function pause() {
    if (state.enabled) api.configure({enabled:false})
    else edit(true)
  }
  return <section className="kmph-content" hidden={!active} aria-label="过程全译">
    {editing ? <div className="kmph-row kmph-spread kmph-pad"><strong>翻译设置</strong><Action icon="cancel" label="关闭翻译设置" onClick={()=>edit(false)}/></div> :
    <div className="kmph-row kmph-spread kmph-pad">
      <div className="kmph-switch" role="group" aria-label="显示语言">
        {Object.entries({zh:'中文',both:'双语',en:'原文'}).map(([v,label])=>
          <Action key={v} aria-pressed={mode===v} onClick={()=>setMode(v)}>{label}</Action>)}
      </div>
      <div className="kmph-row">
        <Action className={state.enabled?'kmph-running':'kmph-primary'} onClick={pause}>{state.enabled?'暂停翻译':'开启翻译'}</Action>
        <Action icon="settings" label="翻译设置" aria-expanded={editing} onClick={()=>edit(!editing)}/>
      </div>
    </div>}
    {editing && <Options api={api} state={state} close={()=>edit(false)}/>}
    <div className="kmph-scroll kmph-feed" hidden={editing} ref={scroll.ref} onScroll={scroll.check}>
      {rows.length>amount && <Action className="kmph-center" onClick={loadMore}>↑ 查看更早的消息（还有 {rows.length-amount} 条）</Action>}
      {rows.length ? <ol>
        {rows.slice(-amount).map(row=><Step key={row.id} row={row} mode={mode} enabled={state.enabled}
          protectedOutput={row.toolOutput && !state.includeTools} api={api}/>)}
      </ol> : <Empty title="等待过程消息" icon="process">在主对话中发起任务，已加载的步骤将在这里出现。{!state.enabled && '开启翻译即可自动补译。'}</Empty>}
    </div>
    <div className="kmph-foot" hidden={editing}>
      <div className="kmph-row kmph-spread">
        <span>{state.enabled?providers[state.provider]:'翻译已关闭'} · 已加载 {rows.length} 条{pending>0?' · 待译 '+pending:''}{failures>0?' · 失败 '+failures:''}</span>
        {scroll.away && <Action onClick={scroll.move}>↓ 回到最新</Action>}
      </div>
      {(state.historyAvailable || state.loadingHistory) && <div className="kmph-history">
        <Action className="kmph-outline" disabled={state.loadingHistory} aria-busy={!!state.loadingHistory}
          onClick={()=>api.loadHistory()}>
          {state.loadingHistory?'正在加载历史过程…':state.enabled?'加载并补译全部历史过程':'加载全部历史过程'}
        </Action>
        {state.enabled && <span>将按当前设置翻译，可能增加用量。</span>}
      </div>}
    </div>
  </section>
}

function Ask({api, state, active, edit}) {
  const [draft, setDraft] = React.useState(()=>questionDrafts.get(api) || '')
  const type = text => {questionDrafts.set(api,text);setDraft(text)}
  const [image, attach] = React.useState('')
  const [reading, setReading] = React.useState(false)
  const [error, warn] = React.useState('')
  const [confirm, setConfirm] = React.useState(false)
  const input = React.useRef(null)
  const picker = React.useRef(null)
  const scroll = useFollowLatest(active,state.conversation,state.asking)
  const blocked = reading || state.asking
  function upload(file){
    if (!file || blocked) return
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>=4*1024*1024 || !file.size) {
      warn('请选择小于 4 MB 的 JPG、PNG 或 WebP 图片。')
      return
    }
    warn('')
    setReading(true)
    const reader = new FileReader()
    reader.onload = ()=>attach(reader.result)
    reader.onerror = ()=>warn('无法读取图片，请换一张。')
    reader.onloadend = ()=>setReading(false)
    reader.readAsDataURL(file)
  }
  function send(q=draft, picture=image){
    if(blocked || (!q.trim() && !picture)) return
    api.ask(q.trim() || '请讲解这张图片。',picture || undefined)
    if(!api.getSnapshot().error && q===draft && picture===image){
      warn('')
      type('')
      attach('')
    }
    scroll.move()
  }
  return <section className="kmph-content" hidden={!active} aria-label="独立讲解">
    <div className="kmph-row kmph-spread kmph-pad kmph-help">
      <span>讲解模型 · {state.model || '跟随会话'}</span>
      {state.conversation.length>0 && !state.asking && (confirm ?
        <div className="kmph-row"><Action className="kmph-danger" onClick={()=>{api.clearChat();setConfirm(false)}}>确认清空</Action><Action onClick={()=>setConfirm(false)}>取消</Action></div>
        : <Action onClick={()=>setConfirm(true)}>清空讲解</Action>)}
    </div>
    <div className="kmph-scroll kmph-stack kmph-body" ref={scroll.ref} onScroll={scroll.check}>
      {!state.conversation.length && !state.asking && <Empty title="想弄懂哪一段？" icon="explain">在对话中选中文字，点「讲一下」。也可以在这里粘贴文字或图片。提问会发给讲解模型，主任务照常进行。</Empty>}
      {state.conversation.map((turn,i)=><article key={i} className="kmph-stack">
        <div className="kmph-question kmph-text">{turn.image && <img alt="提问附图" src={turn.image}/>}{turn.q}</div>
        {turn.a && <div className="kmph-answer">{api.render(turn.a)}</div>}
        {turn.a && (!state.asking || i<state.conversation.length-1) && <div className="kmph-row kmph-tools">
          <Action icon="save" onClick={()=>edit({q:turn.q,a:turn.a,source:turn.source || 'DSH 讲解'})}>存为卡片</Action>
          <Action onClick={()=>api.toDraft(turn.a)}>带回对话</Action>
          <Action icon="copy" label="复制回答" onClick={()=>api.copy(turn.a)}/>
        </div>}
        {!turn.a && !state.asking && <Action className="kmph-center" onClick={()=>send(turn.q,turn.image)}>重新提问</Action>}
      </article>)}
      {state.asking && <div className="kmph-help" role="status">正在讲解…</div>}
    </div>
    <div className="kmph-stack kmph-composer">
      {error && <div role="alert" className="kmph-error">{error}</div>}
      {image && <div className="kmph-row"><img className="kmph-thumb" alt="附图预览" src={image}/><Action icon="cancel" onClick={()=>attach('')}>移除图片</Action>
        <div className="kmph-help">发送后图片将存入 DSH 附件库并提供给讲解模型。</div></div>}
      {state.conversation.length>0 && !blocked && !draft && !image && <div className="kmph-row kmph-tools">
        {['换个例子','讲得更简单些'].map(q=><Action key={q} onClick={()=>{type(q);input.current?.focus()}}>{q}</Action>)}
      </div>}
      <textarea rows={3} aria-label="提问" ref={input} value={draft}
        placeholder={state.conversation.length?'继续追问…':'输入问题或粘贴图片…'}
        onPaste={e=>{const img=Array.from(e.clipboardData.files).find(f=>f.type.startsWith('image/'));if(img){e.preventDefault();upload(img)}}}
        onChange={e=>type(e.target.value)}
        onKeyDown={e=>{if(!e.nativeEvent.isComposing && e.key==='Enter' && (e.ctrlKey||e.metaKey)){e.preventDefault();send()}}}/>
      <div className="kmph-row kmph-spread">
        <input hidden type="file" ref={picker} accept="image/jpeg,image/png,image/webp" onChange={e=>{upload(e.target.files?.[0]);e.target.value=''}}/>
        <Action icon="image" disabled={blocked} onClick={()=>picker.current?.click()}>{reading?'读取中…':'添加图片'}</Action>
        {state.asking?<Action className="kmph-outline" onClick={()=>api.cancel()}>停止讲解</Action>:
          <Action className="kmph-primary" icon="send" title="发送提问（Ctrl + Enter）" aria-keyshortcuts="Control+Enter Meta+Enter" disabled={blocked||(!draft.trim()&&!image)} onClick={()=>send()}>发送</Action>}
      </div>
    </div>
  </section>
}

function downloadCard(card) {
  const name = card.q.replace(/[\\/:*?"<>|\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim().slice(0,65)
  const markdown = '# '+card.q.replace(/\s+/g,' ')+'\n\n'+card.a+'\n'+(card.source?'\n---\n\n来源 · '+card.source+'\n':'')
  const url = URL.createObjectURL(new Blob([markdown],{type:'text/markdown;charset=utf-8'}))
  const anchor = document.createElement('a')
  anchor.download = 'KMP - '+(name || '知识卡片')+'.md'
  anchor.href = url
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}

function Editor({api, card}) {
  const [{q='',a='',source=''}, setDraft] = React.useState(()=>cardDrafts.get(card) || card)
  function update(patch){
    const next = {q,a,source,...patch}
    cardDrafts.set(card,next)
    setDraft(next)
  }
  const [busy, pending] = React.useState(false)
  const [error, warn] = React.useState('')
  React.useEffect(()=>{
    setDraft(cardDrafts.get(card) || card)
    warn('')
  },[card])
  async function save() {
    if (busy || !q.trim() || !a.trim()) return
    pending(true)
    warn('')
    try {
      await api.saveCard({id:card.id,q:q.trim(),a:a.trim(),source:source.trim()})
    } catch (e) {
      warn(e?.message || '保存失败，请重试。')
    } finally {
      pending(false)
    }
  }
  return <div className="kmph-scroll kmph-body kmph-stack">
    <div className="kmph-row kmph-spread">
      <strong>{card.id?'编辑卡片':'新建卡片'}</strong>
      <Action onClick={()=>{cardDrafts.delete(card); api.editCard(null)}} disabled={busy}>取消</Action>
    </div>
    <label className="kmph-label">问题
      <textarea rows={2} placeholder="给这条知识起一个便于自测的问题" value={q} onChange={e=>update({q:e.target.value})}/>
    </label>
    <label className="kmph-label">答案
      <textarea rows={8} placeholder="记录结论、例子或解题思路" value={a} onChange={e=>update({a:e.target.value})}/>
    </label>
    <label className="kmph-label">来源或原文摘录（可选）
      <textarea rows={2} value={source} onChange={e=>update({source:e.target.value})}/>
    </label>
    <div className="kmph-help">卡片保存在当前工作区的浏览器本地存储中，只保存文字。可导出 Markdown 备份。</div>
    {error && <div className="kmph-error" role="alert">{error}</div>}
    <div className="kmph-row">
      <Action className="kmph-primary" icon="save" disabled={busy || !q.trim() || !a.trim()} onClick={save}>{busy?'保存中…':'保存卡片'}</Action>
    </div>
  </div>
}

function Practice({api, card, quit}) {
  const [draft, type] = React.useState('')
  const [show, reveal] = React.useState(false)
  return <div className="kmph-scroll kmph-body kmph-stack">
    <div className="kmph-row kmph-spread"><strong>考考我</strong><Action onClick={quit}>退出自测</Action></div>
    <h2>{card.q}</h2>
    <textarea rows={5} aria-label="自测草稿" value={draft} onChange={e=>type(e.target.value)} placeholder="先用自己的话回答，也可以默想…"/>
    <div className="kmph-help">仅供自己对照。草稿不会发送给模型，退出后清空。</div>
    {show && <div className="kmph-answer">{api.render(card.a)}</div>}
    <div className="kmph-row">
      <Action className="kmph-primary" onClick={()=>show?quit():reveal(true)}>{show?'完成自测':'展开参考答案'}</Action>
      {show && <Action onClick={()=>{type('');reveal(false)}}>再试一次</Action>}
    </div>
  </div>
}

function Detail({api, card, back}) {
  const [quiz, test] = React.useState(false)
  const [confirm, deleting] = React.useState(false)
  if (quiz) return <Practice api={api} card={card} quit={()=>test(false)}/>
  return <div className="kmph-scroll kmph-body kmph-stack">
    <div className="kmph-row kmph-spread">
      <Action icon="back" onClick={back}>全部卡片</Action>
      <Action onClick={()=>api.editCard(card)}>编辑</Action>
    </div>
    <h2>{card.q}</h2>
    <div className="kmph-answer">{api.render(card.a)}</div>
    {card.source && <div className="kmph-quote kmph-text">来源 · {card.source}</div>}
    <div className="kmph-row">
      <Action className="kmph-primary" onClick={()=>test(true)}>考考我</Action>
      <Action className="kmph-outline" onClick={()=>api.toDraft(card.a)}>带回对话</Action>
      <Action icon="copy" label="复制答案" onClick={()=>api.copy(card.a)}/>
    </div>
    <div className="kmph-row kmph-spread kmph-divider">
      <Action icon="download" onClick={()=>downloadCard(card)}>导出 Markdown</Action>
      {!confirm && <Action className="kmph-danger" onClick={()=>deleting(true)}>删除</Action>}
    </div>
    {confirm && <div className="kmph-stack">
      <div className="kmph-error">确定删除这张卡片？删除后无法恢复。</div>
      <div className="kmph-row">
        <Action className="kmph-danger kmph-outline" onClick={()=>api.deleteCard(card.id)}>确认删除</Action>
        <Action onClick={()=>deleting(false)}>保留</Action>
      </div>
    </div>}
  </div>
}

function Cards({api, state}) {
  const [query, search] = React.useState('')
  const [id, open] = React.useState(null)
  const selected = state.cards.find(card=>card.id===id)
  React.useEffect(()=>{
    if (id!==null && !selected) open(null)
    if (state.draftCard && !state.draftCard.id) { open(null); search('') }
  },[id,selected,state.draftCard])
  const cards = React.useMemo(()=>{
    const term = query.trim().toLocaleLowerCase()
    if (!term) return state.cards
    return state.cards.filter(c=>[c.q,c.a,c.source].some(v=>v?.toLocaleLowerCase().includes(term)))
  },[query,state.cards])
  const draft = state.draftCard
  if (draft) return <Editor api={api} card={draft}/>
  if (selected) return <Detail api={api} card={selected} back={()=>open(null)}/>
  return <>
    <div className="kmph-row kmph-pad">
      <input type="search" value={query} onChange={e=>search(e.target.value)} aria-label="搜索卡片" placeholder="搜索问题、答案或来源"/>
      <Action icon="plus" className="kmph-primary" onClick={()=>api.editCard({q:'',a:'',source:''})}>新建</Action>
    </div>
    <div className="kmph-scroll kmph-body">
      {!cards.length ? (query.trim() ?
        <Empty icon="cards" title="没有找到相关卡片">试试更短的关键词。</Empty>:
        <Empty icon="cards" title="收藏值得回顾的答案">在讲解或主对话的回答下点「存卡」，也可以在这里新建卡片。</Empty>):
        <>
          <div className="kmph-help">当前工作区 · {cards.length} 张</div>
          {cards.map(card=><button key={card.id} type="button" className="kmph-card" onClick={()=>open(card.id)}>
            <strong>{card.q}</strong>
            <span>{card.a}</span>
            {card.created && <small>{new Date(card.created).toLocaleDateString('zh-CN')}</small>}
          </button>)}
        </>}
    </div>
  </>
}

const tabs = [['process','process','过程'],['ask','explain','讲解'],['cards','cards','卡片']]

function SessionPanel({api}) {
  const state = React.useSyncExternalStore(api.subscribe,api.getSnapshot)
  const edit = card => {
    if (state.draftCard) {
      api.tab('cards')
      api.notice('请先保存或取消现有草稿')
      return
    }
    api.editCard(card)
  }
  return <div className="kmph-root" lang="zh-CN">
    <header className="kmph-header">
      <div className="kmph-brand"><Icon name="book"/>哪里不会点哪里</div>
      <nav aria-label="KMP 功能">
        {tabs.map(([id,icon,name])=><Action key={id} aria-pressed={state.tab===id} icon={icon} onClick={()=>api.tab(id)}>{name}</Action>)}
      </nav>
    </header>
    {state.notice && <div className="kmph-notice" role="status">{state.notice}</div>}
    {state.error && <div className="kmph-notice kmph-error" role="alert">{state.error}</div>}
    <Process api={api} state={state} active={state.tab==='process'}/>
    <Ask api={api} state={state} active={state.tab==='ask'} edit={edit}/>
    <section className="kmph-content" hidden={state.tab!=='cards'} aria-label="知识卡片">
      <Cards api={api} state={state}/>
    </section>
  </div>
}

export default function Panel({api,sessionId}) {
  return <SessionPanel key={sessionId} api={api}/>
}

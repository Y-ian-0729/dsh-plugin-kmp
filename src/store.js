import {translateText,localize,canAppendSentence} from './translate.js'
import {watchFeed} from './feed.js'

const prefix='kmp-study:v1:'
const settings=prefix+'prefs'
function read(key,fallback){
  try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}
}
function readCards(key){
  const data=read(key,[])
  return Array.isArray(data)?data.filter(c=>c && ['id','q','a','source'].every(k=>typeof c[k]==='string')):[]
}
function livePrefix(t) {
  // Translate only complete clauses while a row is changing. In particular never
  // transmit the trailing portion of an unterminated code block.
  if((t.match(/^\s*[\x60~]{3}/gm)?.length??0)%2) return ''
  return t.match(/^[\s\S]*(?:\n|[。！？]|[.!?](?=\s|$))/)?.[0] || ''
}
export function createStore({ctx,id,workspace,model,remote,render,input,listen=watchFeed}){
  const cardKey=prefix+'cards:'+workspace
  const prefs=read(settings,{})
  const listeners=new Set(), jobs=new Map(), memo=new Map(), shared=new Map()
  let state={tab:'process',rows:[],asking:false,conversation:[],draftCard:null,cards:readCards(cardKey),model,
    historyAvailable:false,loadingHistory:false,
    notice:'',error:'',provider:['bing','model','google'].includes(prefs.provider)?prefs.provider:'bing',
    enabled:prefs.auto===true,auto:prefs.auto===true,includeTools:prefs.includeTools===true,includeFinal:prefs.includeFinal===true}
  let refs=0, disposed=false, askJob, closeFeed, closeHistory, historyJob, timer, wake, generation=0, busy=0, inputs=[]
  function patch(diff){
    if(disposed)return
    state={...state,...diff}
    for(const l of listeners)l()
  }
  function notice(s){patch({notice:s});clearTimeout(timer);timer=setTimeout(()=>patch({notice:''}),3600)}
  function abortTranslation(){
    generation++;clearTimeout(wake)
    for(const task of jobs.values())task.abort()
    jobs.clear();shared.clear()
  }
  function eligible(r){return (!r.toolOutput||state.includeTools)&&(!r.final||state.includeFinal)}
  function merge(rows,reset=false){
    inputs=rows
    const old=new Map(state.rows.map(r=>[r.id,r]))
    const next=rows.map(r=>{
      const prior=old.get(r.id)
      old.delete(r.id)
      if(!reset&&prior&&prior.text===r.text&&prior.running===r.running&&prior.kind===r.kind&&prior.final===r.final&&prior.toolOutput===r.toolOutput&&prior.stable===r.stable&&prior.literal===r.literal&&prior.localZh===r.localZh)return prior
      if(r.literal)return {...r,zh:r.localZh||r.text}
      if(!reset&&prior?.translatedPrefix&&r.text.startsWith(prior.translatedPrefix)){
        return {...r,zh:prior.zh,translatedPrefix:prior.translatedPrefix,pending:r.text!==prior.translatedPrefix}
      }
      return {...r,pending:!!r.running||undefined}
    })
    for(const k of old.keys())jobs.get(k)?.abort()
    patch({rows:next})
    pump()
  }
  function update(id,text,diff){
    const n=state.rows.findIndex(r=>r.id===id&&r.text===text)
    if(n<0)return
    const rows=state.rows.slice()
    rows[n]={...rows[n],...diff}
    patch({rows})
  }
  function schedule(){
    clearTimeout(wake)
    wake=setTimeout(pump,350)
  }
  function pump(){
    if(!state.enabled||disposed||!refs)return
    const batch=[]
    for(let i=state.rows.length-1;i>=0&&busy+batch.length<2;i--){
      const r=state.rows[i]
      if(!eligible(r)||r.error||jobs.has(r.id)||r.literal||(r.zh!==undefined&&!r.pending))continue
      const text=r.running&&!r.stable?livePrefix(r.text):r.text
      if(!text||r.translatedPrefix===text)continue
      batch.push({r,text})
    }
    for(const {r,text} of batch)void run(r,text)
  }
  async function run(r,text){
    const token=generation,provider=state.provider
    const ctrl=new AbortController()
    jobs.set(r.id,ctrl);busy++
    const {signal}=ctrl
    const send=async safe=>{
      const key=provider+':'+safe
      const cached=shared.get(key)
      if(cached&&!cached.signal.aborted)return cached.promise
      const promise=(async()=>{
        const response=await remote().translate(JSON.stringify({provider,sessionId:id,text:safe}),signal)
        if(typeof response==='string')return response
        if(!response?.ok)throw new Error('翻译请求失败')
        return response.value
      })()
      shared.set(key,{promise,signal})
      try{return await promise}finally{if(shared.get(key)?.promise===promise)shared.delete(key)}
    }
    try{
      update(r.id,r.text,{busy:true})
      const append=r.zh&&canAppendSentence(text,r.translatedPrefix)
      const fragment=append?text.slice(r.translatedPrefix.length):text
      const result=localize(fragment)??await translateText(fragment,send,{signal,cache:memo,maxTextChars:1800})
      const zh=append?r.zh+result:result
      if(token===generation&&!signal.aborted){
        const latest=state.rows.find(item=>item.id===r.id)
        if(latest&&!latest.literal&&latest.text.startsWith(text)){
          update(r.id,latest.text,{zh,translatedPrefix:text,busy:false,pending:latest.text!==text,error:''})
        }
      }
    }catch{
      if(!signal.aborted&&token===generation)update(r.id,r.text,{busy:false,error:'翻译失败，已保留原文'})
    }finally{
      busy--
      if(jobs.get(r.id)===ctrl)jobs.delete(r.id)
      if(memo.size>600)for(const k of [...memo.keys()].slice(0,memo.size-500))memo.delete(k)
      if(!disposed&&refs&&state.enabled){
        if(r.running)schedule()
        else queueMicrotask(pump)
      }
    }
  }
  function persist(cards){
    try{
      localStorage.setItem(cardKey,JSON.stringify(cards))
      patch({cards,draftCard:null})
      return true
    }catch{notice('本地存储不可写或已满，草稿已保留');return false}
  }
  function reloadCards(e){if(e.key===cardKey)patch({cards:readCards(cardKey)})}
  const api={
    getSnapshot:()=>state,
    subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)},
    render,notice,
    tab(tab){patch({tab})},
    async loadHistory(){
      if(!refs||disposed||historyJob)return
      const job=historyJob={}
      patch({loadingHistory:true})
      try{
        const session=ctx.sessions.binding(id)?.session
        if(!session?.loadOlder)return
        while(refs&&!disposed&&historyJob===job){
          const before=session.getSnapshot()
          if(!before.hasMore||before.loadingOlder)break
          const count=inputs.length
          await session.loadOlder({deferConsumption:false})
          if(historyJob!==job||disposed)return
          const after=session.getSnapshot()
          if(after.historyLoadStatus==='error')throw new Error('history')
          if(after===before&&count===inputs.length)break
          if(!after.hasMore||after.historyLoadStatus==='pendingConsumption')break
        }
        if(historyJob===job)patch({historyAvailable:!!session.getSnapshot().hasMore})
      }catch{if(historyJob===job)notice('暂时无法加载更多记录，请稍后重试')}
      finally{if(historyJob===job){historyJob=null;patch({loadingHistory:false})}}
    },
    attach(){
      if(++refs===1){
        try{closeFeed=listen(ctx,id,rows=>merge(rows))}catch{notice('暂时无法读取本会话的过程消息，可粘贴内容讲解')}
        try{
          const session=ctx.sessions.binding(id)?.session
          if(session?.loadOlder){
            const sync=()=>{
              const available=!!session.getSnapshot().hasMore
              if(available!==state.historyAvailable)patch({historyAvailable:available})
            }
            closeHistory=session.subscribe(sync)
            sync()
          }
        }catch{}
        globalThis.addEventListener?.('storage',reloadCards)
        patch({cards:readCards(cardKey)})
        pump()
      }
      return ()=>{
        if(--refs===0){
          closeFeed?.();closeFeed=undefined;abortTranslation()
          closeHistory?.();closeHistory=historyJob=null
          globalThis.removeEventListener?.('storage',reloadCards)
          patch({loadingHistory:false,rows:state.rows.map(r=>r.busy?{...r,busy:false}:r)})
        }
      }
    },
    get active(){return !!refs||state.asking},
    configure(diff){
      const change=diff.provider&&diff.provider!==state.provider
      abortTranslation()
      if(change)memo.clear()
      patch({...diff,rows:state.rows.map(r=>({...r,busy:false,error:''}))})
      const {auto,provider,includeFinal,includeTools}=state
      try{localStorage.setItem(settings,JSON.stringify({auto,provider,includeFinal,includeTools}))}catch{notice('无法记住偏好，本次会话仍然可用')}
      merge(inputs,!!change)
    },
    retry(key){patch({rows:state.rows.map(r=>r.id===key?{...r,error:'',zh:undefined,translatedPrefix:''}:r)});pump()},
    editCard(card){patch({tab:'cards',draftCard:card})},
    saveCard({id:key,q,a,source}){
      q=q.trim();a=a.trim()
      if(!q||!a)return notice('请填写问题和答案')
      const cards=readCards(cardKey)
      const previous=cards.find(c=>c.id===key)
      if(key&&!previous)return notice('原卡片已被删除，请另存')
      if(cards.some(c=>c.q===q&&c.a===a&&c.id!==key)){
        if(!key)patch({cards,draftCard:null})
        return notice('已有相同问答，未重复创建')
      }
      const next={id:key||crypto.randomUUID(),q,a,source:source||'',created:previous?.created??Date.now()}
      if(persist([next,...cards.filter(c=>c.id!==key)]))notice(key?'卡片已更新':'已保存到本地卡片')
    },
    deleteCard(key){if(persist(readCards(cardKey).filter(c=>c.id!==key)))notice('卡片已删除')},
    copy:async text=>{
      try{await navigator.clipboard.writeText(text);notice('已复制')}catch{notice('无法写入剪贴板，请手动复制')}
    },
    toDraft(text){
      try{if(input()?.insertQuote?.(text)){notice('已放入主对话草稿，尚未发送');return}}catch{}
      return api.copy(text)
    },
    explain(text){
      patch({tab:'ask'})
      if(state.asking)return notice('上一条讲解仍在生成，请等待或先停止')
      api.clearChat()
      return api.ask('请讲解这段内容：\n'+text)
    },
    cancel(){askJob?.abort();askJob=null;patch({asking:false})},
    clearChat(){api.cancel();patch({conversation:[],error:''})},
    async ask(question,image){
      const q=question.trim()
      if(!q||state.asking)return
      const ctrl=new AbortController()
      askJob=ctrl
      const history=state.conversation.filter(t=>t.a).slice(-4).map(t=>'问：'+t.q+'\n答：'+t.a).join('\n').slice(-12000)
      const text=(history?'此前问答（仅供理解本次问题）\n'+history+'\n本次问题\n':'')+q
      if(text.length>68000){patch({error:'材料过长，请选取较短段落'});return}
      const before=state.conversation.slice(-30)
      let a=''
      const emit=()=>patch({conversation:[...before,{q,a,image,source:'DSH · 独立讲解'}]})
      patch({tab:'ask',error:'',asking:true});emit()
      try{
        const stream=remote().explain(JSON.stringify({sessionId:id,text,image}),ctrl.signal)
        for await(const frame of stream){
          ctrl.signal.throwIfAborted()
          const part=JSON.parse(frame)
          if(part.error){patch({error:part.error});return}
          a+=part.text;emit()
        }
        if(!a&&!ctrl.signal.aborted)patch({error:'没有收到讲解，请检查模型设置'})
      }catch{
        if(!ctrl.signal.aborted)patch({error:'DSH 讲解服务暂不可用，请检查模型或重新加载插件'})
      }finally{if(askJob===ctrl){askJob=null;patch({asking:false})}}
    },
    dispose(){
      disposed=true;clearTimeout(timer);abortTranslation();askJob?.abort()
      globalThis.removeEventListener?.('storage',reloadCards)
      closeHistory?.();closeFeed?.();listeners.clear();memo.clear()
    }
  }
  return api
}

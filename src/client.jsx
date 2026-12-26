import React from 'react'
import {createPortal} from 'react-dom'
import MarkdownIt from 'markdown-it'
import math from '@vscode/markdown-it-katex'
import Panel from './panel.jsx'
import {createStore} from './store.js'
import {contract} from './contract.js'
import {getAnswer} from './feed.js'

export const inject=['slots','sessions','remote']
const key='kmp-study'
const md=new MarkdownIt({html:false,linkify:false,breaks:true})
md.use(math.default??math,{throwOnError:false,trust:false,output:'mathml',maxExpand:200,enableFencedBlocks:true})
// Do not load model-provided external resources or navigate away from DSH.
md.renderer.rules.image=()=> '〔图片〕'
md.renderer.rules.link_open=()=>'<span>'
md.renderer.rules.link_close=()=>'</span>'
function render(value) {
  try{return <div dangerouslySetInnerHTML={{__html:md.render(value)}}/>}catch{return <pre>{value}</pre>}
}
const optional=(ctx,name)=>{try{return ctx.get(name)}catch{return undefined}}
function workspaceOf(ctx,id){
  const workspaces=optional(ctx,'workspaces')?.list?.getSnapshot()?.items??[]
  return workspaces.find(w=>w.sessionIds?.includes(id))?.workspaceId||'session-'+id
}
function modelOf(ctx,id) {
  try{
    const selection=ctx.sessions.binding(id)?.session?.projections?.faceOf('modelSelection')?.getSnapshot()
    return (selection?.next??selection?.lastUsed)?.model||''
  }catch{return ''}
}
export async function apply(ctx) {
  const stores=new Map(),inputs=new Map()
  const source={sessions:ctx.sessions,get uiConversation(){return optional(ctx,'uiConversation')}}
  const release=await ctx.remote.$mount(contract)
  const remote=()=>optional(ctx,'remote:kmpStudy')??optional(ctx,'remote.kmpStudy')??ctx.remote.kmpStudy
  const take=id=>{
    if(!stores.has(id)){
      if(stores.size>=16){
        for(const [k,v] of stores)if(!v.active&&!v.getSnapshot().draftCard){
          v.dispose();stores.delete(k);inputs.delete(k);break
        }
      }
      const rpc=()=> {
        const service=remote()
        if(typeof ctx.remote.$stream==='function')return service
        return {translate:(...args)=>service.translate(...args),async *explain(...args){
          const ret=await service.explainOnce(...args)
          if(typeof ret==='string'){yield ret;return}
          if(!ret?.ok)throw new Error('未完成')
          yield ret.value
        }}
      }
      const api=createStore({ctx:source,id,workspace:workspaceOf(ctx,id),model:modelOf(ctx,id),remote:rpc,render,input:()=>inputs.get(id)})
      stores.set(id,api)
    }
    return stores.get(id)
  }
  let sidebar
  const open=id=>{
    if(sidebar){
      try{sidebar.openTab(key);return}catch{}
    }
    globalThis.dispatchEvent(new CustomEvent('kmp-open-study',{detail:id}))
  }
  function useApi({sessionId,inputActions}){
    const api=take(sessionId)
    React.useEffect(()=>{
      if(inputActions)inputs.set(sessionId,inputActions)
      return api.attach()
    },[api,inputActions,sessionId])
    return api
  }
  function Body(props){
    const api=useApi(props)
    return <div className="kmph-surface"><Panel api={api} sessionId={props.sessionId}/></div>
  }
  function Header(props){
    const {sessionId}=props
    useApi(props)
    const [show,set]=React.useState(false)
    React.useEffect(()=>{
      const listen=e=>{if(e.detail===sessionId)set(true)}
      globalThis.addEventListener('kmp-open-study',listen)
      return ()=>globalThis.removeEventListener('kmp-open-study',listen)
    },[sessionId])
    return <>
      <button className="kmph-launch" type="button" title="哪里不会点哪里 · 过程翻译与讲解" onClick={()=>open(sessionId)}>KMP 学习</button>
      {show&&createPortal(<section className="kmph-floating" aria-label="KMP 学习">
        <button className="kmph-launch" onClick={()=>set(false)}>关闭 ×</button>
        <Body {...props}/>
      </section>,document.body)}
    </>
  }
  function Explain({sessionId,readText,clearSelection,dismiss}){
    return <button className="kmph-launch" type="button" onPointerDown={e=>e.preventDefault()}
      onClick={()=>{const s=readText(); if(s){clearSelection();open(sessionId);take(sessionId).explain(s)}dismiss()}}>讲一下</button>
  }
  function Bookmark({sessionId,messageId}){
    return <button className="kmph-launch" type="button" title="存为知识卡片" onClick={()=>{
      const api=take(sessionId)
      const a=getAnswer(source,sessionId,messageId)
      open(sessionId)
      if(!a)return api.notice('无法读取这条回复，请选择文字或手动粘贴')
      if(api.getSnapshot().draftCard){api.tab('cards');api.notice('请先保存或取消现有草稿');return}
      api.editCard({q:a.split('\n')[0].replace(/^[#*>\s]+/,'').slice(0,60),a,source:'DSH · '+sessionId+' · '+messageId})
    }}>存卡</button>
  }
  const slot=(name,fields,component)=>ctx.slots.inject(name,()=>ctx.slots.register({name,...fields},component))
  slot('conversation.session.header.actions',{id:key,order:1},Header)
  slot('conversation.chat.selection-actions',{id:key,order:0},Explain)
  slot('conversation.chat.assistant-actions',{id:key,order:25},Bookmark)
  ctx.inject(['sidebarRightTabs','sidebarRight'],child=>{
    child.effect(()=>child.sidebarRightTabs.register({
      id:key,kind:key,title:()=>'KMP 学习',priority:'extension',
      guide:[{id:key,order:40,title:()=>'KMP 学习',description:()=>'过程翻译、独立讲解与知识卡片'}]
    }))
    child.slots.inject('sidebar.right.pane.tab',()=>child.slots.register({name:'sidebar.right.pane.tab',key},Body))
    sidebar=child.sidebarRight
    return ()=>{sidebar=undefined}
  })
  return async ()=>{
    for(const s of stores.values())s.dispose()
    stores.clear();inputs.clear()
    if(typeof release==='function')await release()
  }
}

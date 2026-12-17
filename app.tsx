import {useRef,useState,useEffect} from 'react'
import {definePluginApp,useRpc,useComposer} from '@get-bb/plugin-sdk/app'
import type {rpcContract} from './server'
import type {z} from 'zod'

export function Auto({threadId}:{threadId:string}){
  const rpc=useRpc<typeof rpcContract>()
  const [text,setText]=useState('')
  const [busy,setBusy]=useState(false)
  const lock=useRef(false)
  const [report,setReport]=useState<(z.infer<typeof rpcContract.preview.output>)|null>(null)
  const [notice,setNotice]=useState('')
  const [audit,setAudit]=useState<z.infer<typeof rpcContract.diagnostics.output>|null>(null)
  const [tick,update]=useState(0)
  useEffect(()=>{
    let live=true
    let generation=0
    const refresh=()=>{const id=++generation;return rpc.call('diagnostics',{threadId}).then(v=>{if(live&&id===generation)setAudit(v)}).catch(()=>{if(live&&id===generation)setAudit(null)})}
    void refresh()
    const timer=setInterval(()=>{if(!document.hidden)void refresh()},60000)
    return ()=>{live=false;clearInterval(timer)}
  },[rpc,threadId,tick])
  async function submit(send:boolean){
    if(!text.trim()||lock.current)return
    lock.current=true
    setBusy(true)
    setNotice('')
    setReport(null)
    try {
      const input={threadId,prompt:text}
      const r=send?await rpc.call('sendAuto',input):await rpc.call('preview',input)
      if(r.delivery==='uncertain') setNotice('Delivery unknown. Check thread history before retrying.')
      else if(r.delivery==='busy') setNotice('Use an idle thread with no queued messages. Try again when ready.')
      else if(r.delivery==='unavailable') setNotice('Codex thread or compatible Astra model unavailable.')
      else {
        setReport(r)
        if(r.delivery==='sent'||r.delivery==='queued') {setText('');setAudit(null);update(n=>n+1)}
      }
    }catch{setNotice(send?'Delivery unknown. Check history before retrying.':'Preview failed.')}
    finally{lock.current=false;setBusy(false)}
  }
  const percent=(v:number|null)=>v===null?'unknown':v.toFixed(1)+'%'
  return <details style={{fontSize:13,padding:'8px 16px',borderBottom:'1px solid var(--border)'}}>
    <summary style={{cursor:'pointer'}}>Astra Auto · Economy · {audit?.history[0] ? audit.history[0].auto?'Last request via Auto':'Auto origin unconfirmed':'Route unknown'}{audit?.history[0]?' · '+audit.history[0].effort:''}</summary>
    <p>Text only · Send starts a new Astra turn. BB may remember the model and effort.</p>
    <textarea aria-label="Auto prompt" rows={3} style={{width:'100%',padding:8,border:'1px solid var(--border)',borderRadius:6}}
      disabled={busy} placeholder="Describe the task…" maxLength={32000} value={text}
      onChange={e=>{setText(e.target.value);setReport(null);setNotice('')}}/>
    <div style={{display:'flex',gap:12,paddingBlock:8}}>
      <button disabled={busy||!text.trim()} onClick={()=>submit(false)}>Preview</button>
      <button style={{fontWeight:600}} disabled={busy||!text.trim()} onClick={()=>submit(true)}>Send with Auto ↗</button>
    </div>
    <div role="status">{busy?'Checking usage…':notice}
    {report&&<><strong>{report.delivery} · {report.model} · {report.effort}</strong>
    <div>Context {percent(report.context)} · Last tokens {report.last??'unknown'} · Host quota used {percent(report.quota)}</div>
    {[report.session,report.weekly].map((w,i)=><div key={i}>{i?'Weekly':'5h'} · {w?percent(w.used)+' used / '+w.target+'% paced · resets '+new Date(w.reset).toLocaleString():'unknown'}</div>)}
    {report.reasons.map(reason=><div key={reason}>{reason}</div>)}</>}</div>
    <details><summary>Thread diagnostics · BB request history</summary>
      <button onClick={()=>update(n=>n+1)}>Refresh</button>
      {audit?<>{audit.history.map(h=><div key={h.seq}>#{h.seq} · {h.auto?'Auto':'Other'} · {h.model} · {h.effort} · {h.tier}</div>)}
      <p>Latest token sample {audit.lastTokens??'unknown'} · Last fallback in sample {audit.fallback??'none reported'}</p></>:'No telemetry'}
      <small>Requested settings only. Samples are thread-wide. Provider execution and final cost are unverified.</small>
    </details>
  </details>
}
export function First(){
  const c=useComposer()
  const rpc=useRpc<typeof rpcContract>()
  const lock=useRef(false)
  const [note,setNote]=useState('')
  async function send(){
    if(lock.current||c.scope.kind!=='new-thread'||!c.scope.projectId)return
    const projectId=c.scope.projectId
    const env=c.selection?.environment
    const prompt=c.text
    if(c.selection?.providerId!=='codex') return setNote('Select Codex first')
    if(!prompt.trim()||prompt.length>32000||c.attachmentCount)return setNote('Use a text prompt up to 32,000 characters')
    if(env?.type==='provider'&&env.machine?.type!=='existing')return setNote('Select an existing machine')
    const hostId=env?.type==='host'?env.hostId:env?.type==='provider'&&env.machine?.type==='existing'?env.machine.hostId:undefined
    const environmentId=env?.type==='reuse'?env.environmentId:undefined
    const unchanged=()=>c.scope.kind==='new-thread'&&c.scope.projectId===projectId&&c.text===prompt&&
      c.selection?.providerId==='codex'&&JSON.stringify(c.selection.environment)===JSON.stringify(env)&&
      !c.attachmentCount&&!c.isSubmitting&&!c.isSubmittingBlocked
    lock.current=true
    setNote('Checking quota…')
    try{
      const plan=await rpc.call('first',{projectId,prompt,...(hostId?{hostId}:{}),...(environmentId?{environmentId}:{})})
      if(plan.blocked||!plan.model)return setNote('Paused · '+plan.reasons.at(-1))
      if(!unchanged())return setNote('Draft changed. Check before sending.')
      const applied=await c.setSelection({model:plan.model,reasoningLevel:plan.effort,serviceTier:'default'})
      if(!unchanged()||applied.model!==plan.model||applied.reasoningLevel!==plan.effort||
        (applied.serviceTier&&applied.serviceTier!=='default'))return setNote('Selection changed. Check before sending.')
      setNote(plan.model+' · '+plan.effort)
      await c.submit({experimental_data:{astraAuto:true}})
    }catch{setNote('Check Codex, quota and delivery before retrying.')}
    finally{lock.current=false}
  }
  return <div style={{display:'flex',gap:8,padding:6,fontSize:13}}>
    <button onClick={send} type="button" style={{fontWeight:600}}>⚡ Send with Astra Auto</button>
    <span role="status">{note||'Codex · Economy'}</span>
  </div>
}
export default definePluginApp(app=>{
  app.composer.customize({id:'first',scopes:['new-thread'],banners:[{id:'auto',component:First}]})
  app.slots.experimental_threadHeaderRow({
  id:'astra-auto',order:5,component:({threadId})=><Auto key={threadId} threadId={threadId}/>
})})

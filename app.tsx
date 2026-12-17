import {useRef,useState,useEffect} from 'react'
import {definePluginApp,useRpc} from '@get-bb/plugin-sdk/app'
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
    <summary style={{cursor:'pointer'}}>Astra Auto · Economy · {audit?.history[0] ? audit.history[0].auto?'Last request via Auto':'Last request outside Auto':'Route unknown'}{audit?.history[0]?' · '+audit.history[0].effort:''}</summary>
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
export default definePluginApp(app=>app.slots.experimental_threadHeaderRow({
  id:'astra-auto',order:5,component:({threadId})=><Auto key={threadId} threadId={threadId}/>
}))

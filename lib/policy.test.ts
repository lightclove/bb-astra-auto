import {test,expect} from 'bun:test'
import {decide,pick,budget} from './policy'
import install from '../server'

const free={complete:true,context:10,last:10,quota:10}
const hard='Спроектируй миграцию и проверь безопасность'
test('Russian and English task signals',()=>{
  expect(decide('fix typo',free).effort).toBe('low')
  expect(decide('implement',free).effort).toBe('low')
  expect(decide('diagnose and test',free).effort).toBe('medium')
  expect(decide('diagnose deadlock',free).effort).toBe('medium')
  expect(decide(hard,free).effort).toBe('high')
})
test('tightest budget wins at boundaries',()=>{
  for(const [change,result] of [[{last:50000},'low'],[{context:80},'low'],[{quota:80},'low'],
    [{quota:null},'low'],[{quota:95,context:85},'low']] as const)
    expect(decide(hard,{...free,...change}).effort).toBe(result)
})
function fake(){
  const sent:any[]=[]
  let rpc:any
  const thread={providerId:'codex',environmentId:'env',status:'idle',queuedMessageCount:0}
  const windows=[{label:'Current session',usedPercent:12,resetsAt:new Date(Date.now()+3600000).toISOString()},{label:'Weekly limit',usedPercent:52,resetsAt:new Date(Date.now()+3600000).toISOString()}]
  const threads={get:async()=>thread,context:async()=>({usage:{usedTokens:120,modelContextWindow:1000}}),
    events:{list:async()=>[{type:'thread/tokenUsage/updated',data:{tokenUsage:{last:{totalTokens:234}}}}]},
    send:async(r:any)=>{sent.push(r);return {delivery:'sent'}}}
  const system={usageLimits:async({hostId}:any)=>{if(hostId!=='machine')throw Error();return {codex:{status:'ok',windows}}}}
  install({pluginId:'astra-auto',sdk:{providers:{models:async()=>({models:[{...astra('6.3'),supportedReasoningEfforts:['low','medium','high'].map(reasoningEffort=>({reasoningEffort}))}]})},threads,system,environments:{get:async()=>({hostId:'machine'})}},
    rpc:{register:(_:any,r:any)=>rpc=r}} as any)
  return {rpc,thread,threads,sent,windows,system}
}
const request={threadId:'demo',prompt:hard}
test('preview reads telemetry, send recalculates without changing permissions',async()=>{
  const {rpc,sent,windows}=fake()
  expect(await rpc.preview(request)).toMatchObject({effort:'medium',quota:52,last:234,context:12})
  expect(sent).toHaveLength(0)
  windows[1].usedPercent=90
  await rpc.sendAuto(request)
  expect(sent).toEqual([{threadId:'demo',model:'gpt-6.3-astra',mode:'start',serviceTier:'default',
    reasoningLevel:'low',input:[{type:'text',text:hard,mentions:[]}]}])
})
test('busy, exhausted and non-Codex cases never send',async()=>{
  const {rpc,thread,windows,sent}=fake()
  thread.status='active'
  expect((await rpc.sendAuto(request)).delivery).toBe('busy')
  thread.status='idle'
  windows[1].usedPercent=100
  expect((await rpc.sendAuto(request)).delivery).toBe('blocked')
  thread.providerId='other'
  expect((await rpc.sendAuto(request)).delivery).toBe('unavailable')
  expect(sent).toHaveLength(0)
})
test('parallel submissions and missing quota',async()=>{
  const {rpc,system,sent}=fake()
  system.usageLimits=async()=>{throw Error()}
  const [first,second]=await Promise.all([rpc.sendAuto(request),rpc.sendAuto(request)])
  expect(first).toMatchObject({quota:null,effort:'low',delivery:'blocked'})
  expect(second.delivery).toBe('busy')
  expect(sent).toHaveLength(0)
})
function astra(v:string){return {model:'gpt-'+v+'-astra',supportedReasoningEfforts:[{reasoningEffort:'low'}]}}
test('future minor versions sort numerically and never upgrade effort',()=>{
  expect(pick([astra('6.9'),astra('6.10')],'high')).toEqual({model:'gpt-6.10-astra',effort:'low'})
  expect(pick([astra('6.2'),astra('6.4-pro')],'low')).toBeNull()
})
test('pacing responds to time left and protects reserve',()=>{
  const windows=[{label:'Current session',usedPercent:30,resetsAt:new Date(4.9*3600000).toISOString()},
    {label:'Weekly limit',usedPercent:25,resetsAt:new Date(80*3600000).toISOString()}]
  const limits=budget(windows,0)
  expect(decide(hard,{...free,...limits}).effort).toBe('low')
  expect(decide(hard,{...free,...limits}).blocked).toBe(true)
  expect(budget(windows,4*3600000).ahead).toBe(false)
  expect(budget(windows,6*3600000).complete).toBe(false)
  expect(decide(hard,{...free,quota:95}).blocked).toBe(true)
})
test('thread audit distinguishes bypass and drops input text',async()=>{
  const {rpc,threads}=fake()
  const execution={model:'gpt-6.3-astra',reasoningLevel:'low',serviceTier:'default'}
  Object.assign(threads.events,{list:async()=>['other','astra-auto'].map((originPluginId,i)=>({
    type:'client/turn/requested',seq:3-i,data:{execution,originPluginId,input:'PRIVATE_SAMPLE'}}))})
  const audit=await rpc.diagnostics({threadId:'demo'})
  expect(audit.history.map((h:any)=>h.auto)).toEqual([false,true])
  expect(JSON.stringify(audit)).not.toContain('PRIVATE_SAMPLE')
})
test('10,201 quota pairs: no reserve breach or higher effort under pressure',()=>{
  for(let session=0;session<=100;session++)for(let week=0;week<=100;week++){
    const b=budget([{label:'Current session',usedPercent:session,resetsAt:new Date(9000000).toISOString()},
      {label:'Weekly limit',usedPercent:week,resetsAt:new Date(84*3600000).toISOString()}],0)
    const d=decide(hard,{...free,...b})
    const used=Math.max(session,week)
    if(d.blocked!==(used>=68)||used>=53&&d.effort!=='low')throw Error('Mismatch '+session+' '+week)
  }
})
test('two simultaneous eligible sends use one call even with uncertain delivery',async()=>{
  const {rpc,threads}=fake()
  let count=0
  threads.send=async()=>{count++;throw Error('synthetic disconnect')}
  const rows=await Promise.all([rpc.sendAuto(request),rpc.sendAuto(request)])
  expect(rows.map(r=>r.delivery)).toEqual(['uncertain','busy'])
  expect(count).toBe(1)
})

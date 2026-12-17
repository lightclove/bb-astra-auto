import {defineRpcContract,type BbPluginApi} from '@get-bb/plugin-sdk'
import {z} from 'zod'
import {decide,levels,budget,pick} from './lib/policy'

const scope=z.object({threadId:z.string().min(1).max(200)}).strict()
const request=z.object({
  threadId:z.string().min(1).max(200),
  prompt:z.string().max(32000).refine(t=>!!t.trim())
}).strict()
const metric=z.number().nonnegative().nullable()
const windowInfo=z.object({used:z.number(),target:z.number(),reset:z.string()}).nullable()
const result=z.object({
  weekly:windowInfo.optional(),session:windowInfo.optional(),model:z.string().optional(),
  effort:z.enum(levels),context:metric,last:metric,quota:metric,
  blocked:z.boolean(),reasons:z.array(z.string()),
  delivery:z.enum(['preview','blocked','sent','queued','unavailable','uncertain','busy'])
})
const fresh=z.object({projectId:z.string().min(1),prompt:request.shape.prompt,
  environmentId:z.string().min(1).optional(),hostId:z.string().min(1).optional()}).strict()
export const rpcContract=defineRpcContract({
  first:{input:fresh,output:result},
  diagnostics:{input:scope,output:z.object({
    history:z.array(z.object({seq:z.number(),auto:z.boolean(),model:z.string(),effort:z.string(),tier:z.string()})),
    fallback:z.string().nullable(),lastTokens:metric
  })},
  preview:{input:request,output:result}, sendAuto:{input:request,output:result}
})

export default function install(bb:BbPluginApi) {
  const sending=new Set<string>()
  const {threads,environments,system}=bb.sdk
  async function run({threadId,prompt}:z.infer<typeof request>,send:boolean):Promise<z.infer<typeof result>> {
    const empty=decide(prompt,{context:null,last:null,quota:null})
    if(send && sending.has(threadId)) return {...empty,delivery:'busy'}
    if(send) sending.add(threadId)
    let submitted=false
    try {
      const thread=await threads.get({threadId})
      if(thread.providerId!=='codex' || thread.archivedAt!=null || thread.deletedAt!=null)
        return {...empty,delivery:'unavailable'}
      const environmentId=thread.environmentId
      if(!environmentId) return {...empty,delivery:'unavailable'}
      async function quota(id:string){
        const {hostId}=await environments.get({environmentId:id})
        if(!hostId)return budget([])
        const {codex}=await system.usageLimits({hostId,providerId:'codex',refresh:true,signal:AbortSignal.timeout(8000)})
        return budget(codex?.status==='ok'?codex.windows:[])
      }
      const [usage,last,limits,catalog]=await Promise.all([
        threads.context({threadId}).then(r=>r.usage).catch(()=>null),
        threads.events.list({threadId,types:['thread/tokenUsage/updated'],order:'desc',limit:'1'})
          .then(([row])=>row?.type==='thread/tokenUsage/updated'?row.data.tokenUsage.last.totalTokens:null).catch(()=>null),
        quota(environmentId).catch(()=>budget([])),
        bb.sdk.providers.models({environmentId,providerId:'codex',signal:AbortSignal.timeout(8000)})
      ])
      const context=usage && usage.modelContextWindow>0 && usage.usedTokens>=0
        ? usage.usedTokens*100/usage.modelContextWindow : null
      const plan=decide(prompt,{context,last,...limits})
      const route=pick(catalog.models,plan.effort)
      if(!route||catalog.modelLoadError)return {...plan,delivery:'unavailable'}
      if(route.effort!==plan.effort)plan.reasons.push('Lowered to a supported effort')
      const decision={...plan,...route}
      if(!send) return {...decision,delivery:'preview'}
      if(decision.blocked) return {...decision,delivery:'blocked'}
      const current=await threads.get({threadId})
      if(current.status!=='idle'||current.queuedMessageCount || current.environmentId!==environmentId ||
        current.providerId!=='codex'||current.archivedAt!=null||current.deletedAt!=null)
        return {...decision,delivery:'busy'}
      submitted=true
      const {delivery}=await threads.send({threadId,mode:'start',model:route.model,serviceTier:'default',reasoningLevel:decision.effort,
        input:[{type:'text',text:prompt,mentions:[]}]})
      return {...decision,delivery}
    } catch {
      return {...empty,delivery:submitted?'uncertain':'unavailable'}
    } finally { if(send) sending.delete(threadId) }
  }
  bb.rpc.register(rpcContract,{
    first:async({projectId,hostId,environmentId,prompt})=>{
      const machine=environmentId?(await environments.get({environmentId})).hostId:
        hostId??(await bb.sdk.projects.get({projectId})).sources.find(s=>s.isDefault)?.hostId
      if(!machine)throw Error('Select a machine first')
      const [catalog,usage]=await Promise.all([
        bb.sdk.providers.models({hostId:machine,projectId,providerId:'codex',signal:AbortSignal.timeout(8000)}),
        system.usageLimits({hostId:machine,providerId:'codex',refresh:true,signal:AbortSignal.timeout(8000)})
      ])
      const limits=budget(usage.codex?.status==='ok'?usage.codex.windows:[])
      const plan=decide(prompt,{context:null,last:null,...limits})
      const route=pick(catalog.models,plan.effort)
      if(!route||catalog.modelLoadError)throw Error('Astra unavailable')
      return {...plan,...route,delivery:'preview' as const}
    },
    diagnostics:async({threadId})=>{
      const rows=await threads.events.list({threadId,types:['client/turn/requested','provider/modelFallback','thread/tokenUsage/updated'],order:'desc',limit:'50'})
      const history=rows.flatMap(row=>row.type==='client/turn/requested'?[{
        seq:row.seq,auto:row.data.originPluginId===bb.pluginId,model:row.data.execution.model,
        effort:row.data.execution.reasoningLevel,tier:row.data.execution.serviceTier
      }]:[]).slice(0,5)
      const fallback=rows.find(r=>r.type==='provider/modelFallback')
      const last=rows.find(r=>r.type==='thread/tokenUsage/updated')
      return {history,fallback:fallback?.data.fallbackModel??null,lastTokens:last?.data.tokenUsage.last.totalTokens??null}
    },
    preview:r=>run(r,false),sendAuto:r=>run(r,true)})
}

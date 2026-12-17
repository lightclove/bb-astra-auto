export const levels = ['low','medium','high'] as const
export type Metrics = { overPace?:boolean, ahead?:boolean, complete?:boolean, context: number|null, last: number|null, quota: number|null }

export function decide(prompt: string, metrics: Metrics) {
  const groups = [
    /architectur|distributed|migration|архитект|распределён|распределен|миграци/iu,
    /security|vulnerab|authenticat|безопасн|уязвим|авторизац/iu,
    /race condition|deadlock|concurren|corrupt|гонк[аиу]|взаимоблок|параллельн|потер[яию] данных/iu,
    /debug|diagnos|investigat|refactor|оптимиз|отлад|исслед|диагност|рефактор/iu,
    /implement|design|build|реализ|разработ|спроектир|создай/iu,
    /test|verify|benchmark|тест|проверь|замер/iu
  ]
  const hits = groups.map(r=>r.test(prompt))
  const points = hits.reduce((sum,hit,i)=>sum+(hit ? i<3 ? 2 : 1 : 0),0)
    + Number(prompt.length>=500) + Number(prompt.length>=2000)
  const base = points >= 5 ? 2 : points>=2 || prompt.length>500 ? 1 : 0
  let rank = base
  const reasons = ['Complexity score '+points+' → '+levels[base]]
  function cap(limit:number, reason:string){
    rank=Math.min(rank,limit)
    reasons.push(reason+' · cap '+levels[limit])
  }
  const {context,last,quota}=metrics
  if(context!==null && context>=75) cap(0,'Context ≥75%')
  if(last!==null && last>=50000) cap(0,'Last usage ≥50k')
  if(metrics.ahead) cap(0,'Ahead of quota pace')
  if(quota===null || !metrics.complete) cap(0,'Missing quota window')
  else if(quota>=80) cap(0,'Quota usage ≥80%')
  else if(quota>=50) cap(1,'Quota usage ≥50%')
  const blocked=!metrics.complete || quota===null || quota>=95 || !!metrics.overPace
  if(blocked) reasons.push('Paused: missing windows, pace ceiling or 5% reserve')
  return {...metrics,effort:levels[rank],reasons,blocked}
}

type WindowInfo={label:string,resetsAt:string|null,usedPercent:number}
export function budget(windows:WindowInfo[], now=Date.now()){
  const valid=windows.filter(w=>Number.isFinite(w.usedPercent)&&w.usedPercent>=0&&
    (!w.resetsAt||Date.parse(w.resetsAt)>now))
  function windowFor(pattern:RegExp,hours:number){
    const row=valid.filter(w=>pattern.test(w.label)).sort((a,b)=>b.usedPercent-a.usedPercent)[0]
    if(!row?.resetsAt)return null
    const left=(Date.parse(row.resetsAt)-now)/3600000
    if(left>hours+0.05)return null
    const target=Math.max(0,95*(1-left/hours))
    return {used:row.usedPercent,reset:row.resetsAt,target:Math.round(target*10)/10}
  }
  const weekly=windowFor(/week|недел/i,168)
  const session=windowFor(/current session|5\s*[- ]?h|сесси/i,5)
  const quota=valid.length?Math.max(...valid.map(w=>w.usedPercent)):null
  const ahead=[weekly,session].some(w=>w && w.used>w.target+5)
  const overPace=[weekly,session].some(w=>w && w.used>=w.target+20)
  return {weekly,session,quota,ahead,overPace,complete:!!weekly&&!!session}
}

type Model={model:string,supportedReasoningEfforts:{reasoningEffort:string}[],routeProviderId?:string}
export function pick(models:Model[],effort:typeof levels[number]){
  const candidates=models.filter(m=>/^gpt-\d{1,3}\.\d{1,3}-astra$/.test(m.model)
    && (!m.routeProviderId||m.routeProviderId==='codex'))
    .map(m=>({...m,version:m.model.split('-')[1].split('.').map(Number)}))
    .filter(({version:[a,b]})=>a>6||a===6&&b>=3)
    .sort((a,b)=>b.version[0]-a.version[0]||b.version[1]-a.version[1])
  for(const m of candidates){
    const supported=levels.slice(0,levels.indexOf(effort)+1).reverse()
      .find(e=>m.supportedReasoningEfforts.some(x=>x.reasoningEffort===e))
    if(supported)return {model:m.model,effort:supported}
  }
  return null
}

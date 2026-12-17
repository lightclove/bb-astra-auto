import {mock,test,expect} from 'bun:test'
import {Window} from 'happy-dom'
import {act,createElement} from 'react'

const browser=new Window()
Object.assign(globalThis,{window:browser,document:browser.document,IS_REACT_ACT_ENVIRONMENT:true})
const {createRoot}=await import('react-dom/client')
const rpc={call:async(method:string)=>method==='diagnostics'?
  {history:[{seq:42,auto:true,model:'gpt-6.3-astra',effort:'high',tier:'default'}]}:
  {delivery:method==='preview'?'preview':'blocked',effort:'low',quota:98,context:50,reasons:[]}}
let composer:any
mock.module('@get-bb/plugin-sdk/app',()=>({useComposer:()=>composer,useRpc:()=>rpc,definePluginApp:(fn:unknown)=>fn}))
const {Auto,First}=await import('../app')
test('preview and blocked send cannot rewrite last observed effort',async()=>{
  const host=document.createElement('div')
  document.body.appendChild(host)
  const root=createRoot(host)
  try{
    await act(async()=>{root.render(createElement(Auto,{threadId:'synthetic'}))})
    const input=host.querySelector('textarea')!
    await act(async()=>{
      Object.getOwnPropertyDescriptor(browser.HTMLTextAreaElement.prototype,'value')!.set!.call(input,'test')
      input.dispatchEvent(new browser.Event('input',{bubbles:true}) as unknown as Event)
    })
    for(const [index,status] of ['preview','blocked'].entries()){
      await act(async()=>host.querySelectorAll('button')[index].click())
      expect(host.querySelector('strong')?.textContent).toContain(status)
      expect(host.querySelector('strong')?.textContent).toContain('low')
      expect(host.querySelector('summary')?.textContent).toContain('Last request via Auto · high')
    }
  }finally{await act(async()=>root.unmount());host.remove()}
})
test('new chat uses native selection and refuses a mismatched or blocked route',async()=>{
  const host=document.createElement('div')
  document.body.appendChild(host)
  const root=createRoot(host)
  let sends=0
  const route={model:'gpt-6.3-astra',effort:'low',blocked:false}
  Object.assign(rpc,{call:async()=>route})
  composer={scope:{kind:'new-thread',projectId:'p'},selection:{providerId:'codex',environment:{type:'host',hostId:'h'}},
    text:'sample',submit:async()=>{sends++},setSelection:async(x:any)=>({...x,reasoningLevel:'high'})}
  try{
    await act(async()=>{root.render(createElement(First))})
    const click=()=>act(async()=>host.querySelector('button')!.click())
    await click()
    expect(sends).toBe(0)
    composer.setSelection=async(x:any)=>x
    route.blocked=true
    await click()
    expect(sends).toBe(0)
    route.blocked=false
    await click()
    expect(sends).toBe(1)
  }finally{await act(async()=>root.unmount());host.remove()}
})

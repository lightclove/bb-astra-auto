import {mock,test,expect} from 'bun:test'
import {Window} from 'happy-dom'
import {act,createElement} from 'react'

const browser=new Window()
Object.assign(globalThis,{window:browser,document:browser.document,IS_REACT_ACT_ENVIRONMENT:true})
const {createRoot}=await import('react-dom/client')
const rpc={call:async(method:string)=>method==='diagnostics'?
  {history:[{seq:42,auto:true,model:'gpt-6.3-astra',effort:'high',tier:'default'}]}:
  {delivery:method==='preview'?'preview':'blocked',effort:'low',quota:98,context:50,reasons:[]}}
mock.module('@get-bb/plugin-sdk/app',()=>({useRpc:()=>rpc,definePluginApp:(fn:unknown)=>fn}))
const {Auto}=await import('../app')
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

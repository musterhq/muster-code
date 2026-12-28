import React,{useEffect,useRef,useState} from 'react';
import {Monitor, Square} from 'lucide-react';
import './ComputerPane.css';

type App = {id:string; name:string};
type Observation = App & {state:string; text:string};
type Step = {action:'click'|'set_value'|'done';element?:number;value?:string;summary:string};
type Props = {workspace:string;conversation:string;requestId:string;target:string;close:()=>void};
export function ComputerPane({workspace,conversation,requestId,target,close}:Props) {

  const [view,setView]=useState<Observation>();
  const [step,setStep]=useState<Step>();

  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [complete,setComplete]=useState('');
  const epoch=useRef(0);
  function invoke(action:string,args:Record<string,string>={}){
    return window.entry.run('workComputer',{workspace,conversation,request_id:requestId,action,...args});
  }
  function stop(){
    ++epoch.current;
    void invoke('stop').catch(()=>{});
    setView(undefined);setStep(undefined);setBusy('');setError('');setComplete('');
  }
  async function run(action:'start'|'plan'|'apply'){
    if(busy)return;
    const current=++epoch.current;
    setBusy({start:'Connecting to the app…',plan:'Planning one step…',apply:'Waiting for your approval…'}[action]);
    setError('');setComplete('');setStep(undefined);
    try {
      if(action==='start'){
        const result=await invoke('start') as Observation | {summary:string};
        if (epoch.current!==current)return;
        if ('summary' in result) setComplete(result.summary);
        else setView(result);
      } else if(action==='plan'&&view){
        const result=await invoke('plan',{state:view.state}) as Step;
        if(epoch.current===current)setStep(result);
      } else if(action==='apply'&&view&&step&&step.action!=='done'){
        const result=await invoke('apply',{state:view.state}) as {done:boolean};
        if(epoch.current===current){
          setView(undefined);
          setComplete(result.done?'Step applied. Check the app before continuing.':'No step applied.');
        }
      }
    } catch {
      if(epoch.current!==current)return;
      setView(undefined);
      setError(action==='apply'?'Action unconfirmed. Check the app before trying again.':
        action==='plan'?'No step was approved. Check the daily allowance and read the app again.':
        'Couldn’t access the app. Check the workspace permission and macOS Accessibility settings, then try again.');
    } finally { if(epoch.current===current)setBusy(''); }
  }
  useEffect(()=>{void run('start');return ()=>{++epoch.current;void invoke('stop').catch(()=>{});};},[]);
  return <section className="work-computer" aria-label="Computer use">
    <header><Monitor/><strong>Computer use · {target}</strong><button type="button" onClick={()=>{stop();close();}}><Square/>Stop</button></header>
    <div className="work-computer-body">
      {busy&&<p role="status">{busy}</p>}
      {error&&<p role="alert">{error}</p>}
      {complete&&<p role="status">{complete}</p>}
      {view&&<>
        <h2>{view.name}</h2>
        <p>Only the text below and your request will go to your organisation’s model. Stop if it includes private information.</p>
        <pre tabIndex={0}>{view.text}</pre>

        {!busy&&!step&&<button type="button" className="primary" onClick={()=>void run('plan')}>Share with agent</button>}
        {step&&<>
          <h3>{step.action==='done'?'Result':'Review action'}</h3>
          <p>{step.summary}</p>
          {step.action!=='done'&&<>
            <pre>{step.action==='click'?'Click':'Set value'} · {view.text.split('\n').find(line=>line.trim().startsWith('['+step.element+']'))}
              {step.action==='set_value'?'\n'+step.value:''}</pre>
            <button type="button" className="primary" onClick={()=>void run('apply')}>Review action</button>
          </>}
        </>}

      </>}
    </div>
  </section>;
}

import React,{useState} from 'react';
import {Check,Copy,Smartphone} from 'lucide-react';

export function HostedAssistantLink({origin}:{origin:string}){
  const [status,setStatus]=useState<'ready'|'copied'|'manual'>('ready');
  const url=new URL(origin);
  if(url.protocol!=='https:'||/^(?:127\.|0\.0\.0\.0$|localhost\.?$|\[::1\]$)/i.test(url.hostname)){
    return <section className="assistant-host">
      <div><Smartphone size={16}/>Continue on your phone</div>
      <p>Open this workspace at an HTTPS address your phone can reach. A local address only works on this computer.</p>
    </section>;
  }
  return <section className="assistant-host">
    <div><Smartphone size={16}/>Continue on your phone</div>
    <p>Choose <b>Sign in to server</b> in Muster and use this address with your account.</p>
    <button className="assistant-link" aria-label="Copy server address" onClick={async()=>{
      try{await navigator.clipboard.writeText(origin);setStatus('copied');}
      catch{setStatus('manual');}
    }}><span>{origin}</span>{status==='copied'?<Check size={15}/>:<Copy size={15}/>}</button>
    <p role="status">{status==='manual'?'Select the address to copy it.':status==='copied'?'Address copied':''}</p>
  </section>;
}

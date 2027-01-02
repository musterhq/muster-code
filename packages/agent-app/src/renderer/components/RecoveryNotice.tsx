import {CircleStop,Clock3,CloudOff,KeyRound,Lock,RefreshCw} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {startActiveInterval} from '../windowActivity';
import type {Chat} from '../../shared/protocol';
import {invoke} from '../bridge';
import {openProvidersTab, sendMessage} from '../store';
import {openComposerModelPicker} from '../composerContext';
import {useModelControlsVisible} from '../teamPolicy';
import {MODEL_ACCESS_ACTION, MODEL_ACCESS_MESSAGE} from '../../shared/model-access';
import {useStoreSelector} from '../useStore';
import {DefaultModelPicker} from './settings/DefaultModelPicker';
import type {ModelPreference} from '../../shared/domains/settings-protocol';
import './recovery-notice.css';

/** Checking reads the saved provider attempt; it never sends the message again.
 * Admission Retry is offered only for a rejection the runtime classified as retryable, i.e. it proved the provider
 * did not accept the request; it resends the retained draft. Failed network attempts can also offer an explicit retry
 * of the last turn after the transport has been closed. */
/** While the provider reports the saved turn as active, status is re-read on this cadence until it settles or the cap passes. */
export const RECONCILE_POLL_MS=30_000, RECONCILE_POLL_LIMIT_MS=30*60_000;
export function RecoveryNotice({chat,onRetry}:{chat:Chat;onRetry?:()=>Promise<void>}) {
  const [checking,setChecking]=useState(false),[retrying,setRetrying]=useState(false),[result,setResult]=useState(''),[stillRunning,setStillRunning]=useState(false);
  const pending=useRef(false);
  const uncertain=chat.recovery?.kind==='recovery-needed';
  const rejected=chat.recovery?.kind==='admission-rejected' && chat.recovery.retryable;
  const failed=chat.recovery?.kind==='failed' && chat.recovery.retryable;
  const active=chat.status==='running' || chat.status==='stopping';
  // #1324: the credentials work but cannot use this model. Not a sign-in problem: the fix is another model.
  const modelAccess=!!chat.recovery?.modelAccess;
  const modelControls=useModelControlsVisible();
  // The composer's live draft, not the last persisted snapshot: sending a stale
  // chat.draft would send old text and then clear the newer composer contents.
  const live=useStoreSelector(state=>state.composerDrafts[chat.id]?.text)??chat.draft;
  const sending=useStoreSelector(state=>!!state.sending[chat.id]);
  const draft=live.trim();
  const check=async()=>{
    if(pending.current)return;
    pending.current=true;setChecking(true);setResult('');
    try {const response=await invoke('chat.reconcile',{id:chat.id});setStillRunning(!!response.stillRunning);setResult(response.stillRunning?'':response.reason);return !!response.stillRunning;}
    catch(error){setStillRunning(false);setResult(error instanceof Error?error.message:'Could not check the provider attempt.');return false;}
    finally {pending.current=false;setChecking(false);}
  };
  // A chat interrupted by a restart checks itself once, when the window has focus.
  const interrupted=uncertain&&chat.status==='interrupted';
  useEffect(()=>{
    if(!interrupted)return;
    let done=false;
    const run=()=>{if(done)return;done=true;window.removeEventListener('focus',run);void check();};
    if(typeof document.hasFocus!=='function'||document.hasFocus())run();else window.addEventListener('focus',run);
    return()=>{done=true;window.removeEventListener('focus',run);};
  },[interrupted]);
  useEffect(()=>{
    if(!stillRunning)return;
    const started=Date.now();
    const stop=startActiveInterval(()=>{if(Date.now()-started>RECONCILE_POLL_LIMIT_MS){stop();setStillRunning(false);setResult('The provider still reports this turn as active after 30 minutes. Check again later.');return;}void check();},RECONCILE_POLL_MS);
    return stop;
  },[stillRunning]);
  const retry=async()=>{
    if(pending.current || !draft)return;
    pending.current=true;setRetrying(true);setResult('');
    try {if(!(await sendMessage(chat.id,live)))setResult('The message was not sent. Your draft is retained; try again.');}
    finally {pending.current=false;setRetrying(false);}
  };
  // The override for a check that can never answer (provider gone, identity missing): the user is never stuck.
  const proceed=async()=>{
    if(pending.current)return;
    pending.current=true;setResult('');
    try {await invoke('chat.continueAnyway',{id:chat.id});}
    catch(error){setResult(error instanceof Error?error.message:'Could not continue.');}
    finally {pending.current=false;}
  };
  if(chat.autoResume&&!active)return <LimitNotice chat={chat} limit={chat.autoResume}/>;
  if(!chat.error && !uncertain && !rejected && !failed)return null;
  // PER-08 (F42/F43): a user Stop is a normal ending: a neutral "Stopped" note, never a red failure,
  // and nothing to resolve before sending again (the composer is not blocked for 'cancelled').
  const stopped=chat.recovery?.kind==='cancelled';
  const reason=chat.recovery?.reason||chat.error||'';
  const Icon=stopped?CircleStop:modelAccess?Lock:chat.recovery?.auth?KeyRound:uncertain?RefreshCw:CloudOff;
  const headline=stillRunning?'Still running at the provider. This updates when it finishes.'
    :stopped?'Stopped.':modelAccess?MODEL_ACCESS_MESSAGE:chat.recovery?.auth?'Sign in to continue'
    :uncertain?'Check the previous attempt':/\b(?:502|503|504)\b/.test(reason)?'Provider temporarily unavailable'
    :/\b429\b/.test(reason)?'Provider limit reached':failed?'Connection interrupted'
    :rejected?'Message could not be sent':reason;
  // The model-access reason opens with the headline; Details shows only what the provider said after it.
  const detail=modelAccess&&reason.startsWith(headline)?reason.slice(headline.length).trim():reason;
  const details=detail && detail!==headline && !stillRunning;
  return <div className={interrupted||stopped?'chat-error-banner is-interrupted':'chat-error-banner'} role="status" data-recovery={chat.recovery?.kind}>
    <span className="recovery-heading"><Icon size={15} aria-hidden/>{headline}</span>
    {uncertain && <><p>Your draft is retained. Check the existing attempt before sending again.</p><button type="button" className="workspace-inline-link" disabled={checking || active} onClick={()=>void check()}>{checking?'Checking provider status…':stillRunning?'Check now':'Check provider status'}</button> <button type="button" className="workspace-inline-link" data-testid="recovery-continue-anyway" disabled={active} title="Skip the check. The earlier attempt may still be working; nothing is resent." onClick={()=>void proceed()}>Continue anyway</button></>}
    {rejected && <><p>{draft?'Your draft is retained.':'Write a message to retry.'}</p><button type="button" className="workspace-inline-link" aria-busy={retrying||undefined} disabled={retrying || sending || active || !draft} onClick={()=>void retry()}>{retrying?'Retrying…':'Retry now'}</button></>}
    {failed && <button type="button" className="workspace-inline-link" aria-busy={retrying||undefined} disabled={retrying || sending || active || (!draft && !onRetry)} onClick={()=>{
      // Retry re-runs the failed turn; it never sends a follow-up the user is still typing.
      if (onRetry) { if (pending.current) return; pending.current=true; setRetrying(true); void onRetry().finally(()=>{pending.current=false; setRetrying(false);}); }
      else void retry();
    }}>{retrying?'Retrying…':'Retry'}</button>}
    {modelAccess && modelControls && <button type="button" className="workspace-inline-link" data-testid="recovery-pick-model" disabled={active} onClick={()=>openComposerModelPicker(chat.id)}>{MODEL_ACCESS_ACTION}</button>}
    {chat.recovery?.auth && !modelAccess && <button type="button" className="workspace-inline-link" data-testid="recovery-open-providers" onClick={()=>openProvidersTab()}>Open Accounts &amp; providers</button>}
    {details&&<details className="recovery-detail"><summary>Details</summary><div data-error-detail>{detail}</div></details>}
    {result && <p>{result}</p>}
  </div>;
}

/** "3:45 PM", or "Sat 3:45 PM" when the reset is further out than today. */
export function limitResetText(iso:string|null,now=Date.now()):string|undefined {
  const at=iso?Date.parse(iso):NaN;
  if(!Number.isFinite(at))return undefined;
  const date=new Date(at),time=date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  return at-now<20*3_600_000?time:`${date.toLocaleDateString([],{weekday:'short'})} ${time}`;
}
/** #448: the run stopped on a provider usage limit. The existing banner row says when it resets and offers this chat's choice. */
export function LimitNotice({chat,limit}:{chat:Pick<Chat,'id'|'error'|'fallbacks'>;limit:NonNullable<Chat['autoResume']>}) {
  const [error,setError]=useState(''),pending=useRef(false);
  const choose=async(resume:boolean)=>{
    if(pending.current||resume===limit.resume)return;
    pending.current=true;setError('');
    try{await invoke('chat.autoResume',{id:chat.id,resume});}
    catch(cause){setError(cause instanceof Error?cause.message:'Could not change this.');}
    finally{pending.current=false;}
  };
  // Opt-in, off by default: a fallback model continues this chat now instead of waiting for the reset.
  const fallback=async(value:ModelPreference|null)=>{
    setError('');
    const rest=(chat.fallbacks??[]).slice(1).filter(entry=>!value||entry.providerId!==value.providerId||entry.model!==value.model);
    try{await invoke('chat.fallbacks',{id:chat.id,fallbacks:value?[{providerId:value.providerId,model:value.model},...rest]:rest});}
    catch(cause){setError(cause instanceof Error?cause.message:'Could not set the fallback model.');}
  };
  const reset=limitResetText(limit.resumeAt);
  const headline=limit.gaveUp?'Still limited after repeated tries. Muster stopped continuing this chat.'
    :limit.reason==='rate'?`Rate limited by the provider${reset?` · retrying at ${reset}`:''}.`
    :`Usage limit reached${reset?` · resets ${reset}`:''}.`;
  const detail=limit.gaveUp?'Send a message once the limit resets.':limit.resume?'Muster continues this chat then. Queued messages follow in order.':'Send a message when it resets.';
  return <div className="chat-error-banner is-interrupted" role="status" data-recovery="limited">
    <span className="recovery-heading"><Clock3 size={15} aria-hidden/>{headline}</span>
    <p>{detail}</p>
    {!limit.gaveUp&&<span className="limit-choice" role="group" aria-label="After the reset">
      <button type="button" className="workspace-inline-link" aria-pressed={limit.resume} data-testid="limit-resume" onClick={()=>void choose(true)}>Resume at reset</button>
      <button type="button" className="workspace-inline-link" aria-pressed={!limit.resume} data-testid="limit-dont-resume" onClick={()=>void choose(false)}>Don’t resume</button>
    </span>}
    {limit.gaveUp&&<button type="button" className="workspace-inline-link" data-testid="limit-resume" onClick={()=>void choose(true)}>Resume at reset</button>}
    <span className="limit-fallback"><DefaultModelPicker label="Fallback model" value={chat.fallbacks?.[0]?{providerId:chat.fallbacks[0].providerId,model:chat.fallbacks[0].model}:null} emptyLabel="No fallback model" showEffort={false} onChange={value=>void fallback(value)}/></span>
    {error&&<p>{error}</p>}
  </div>;
}

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Bell, BellRing, ChevronLeft, ChevronRight, RefreshCw, Search} from 'lucide-react';
import type {GitHubChecks, GitHubConversation, PullLogItem, PullLogPage} from '../../shared/domains/github-protocol';
import {invoke} from '../bridge';
import {openPullRequestTab,openPullResource} from '../store';
import {startActiveInterval} from '../windowActivity';
import {exactTime} from '../relativeTime';
import {PrStateIcon} from './GitStatus';
import {ResourceState} from './ResourceState';
import {cleanIpcError} from './resourceErrors';
import './pull-request-log.css';

interface Observation {at:string; sha:string; state:string; checks:string; reviews:string}
interface Watch {number:number; entries:Observation[]}
const MAX_WATCHES=8, MAX_ENTRIES=40;

function readWatches(key:string):Watch[] {
  try {
    const saved=JSON.parse(localStorage.getItem(key)??'[]');
    if(!Array.isArray(saved))return [];
    return saved.filter(w=>Number.isSafeInteger(w?.number) && w.number>0 && Array.isArray(w.entries) &&
      w.entries.every((e:Observation)=>e && [e.at,e.sha,e.state,e.checks,e.reviews].every(field=>typeof field==='string'))).slice(0,MAX_WATCHES);
  } catch { return []; }
}
function checksLabel(checks:GitHubChecks,sha:string) {
  if(!sha || checks.headSha!==sha)return 'Checks updating';
  const {passed,failed,pending,skipped}=checks.summary;
  return [failed && `${failed} failed`,pending && `${pending} pending`,passed && `${passed} passed`,skipped && `${skipped} skipped`].filter(Boolean).join(', ') || 'No checks reported';
}
function reviewsLabel(conversation:GitHubConversation) {
  const latest=new Map<string,string>();
  for(const review of [...conversation.reviews].sort((a,b)=>(a.submittedAt??'').localeCompare(b.submittedAt??''))) {
    const state=review.state.toUpperCase();
    if(state==='APPROVED'||state==='CHANGES_REQUESTED'||state==='DISMISSED')latest.set(review.author,state);
  }
  const votes=[...latest.values()];
  const requests=votes.filter(s=>s==='CHANGES_REQUESTED').length;
  const approvals=votes.filter(s=>s==='APPROVED').length;
  return [requests && `${requests} requested changes`,approvals && `${approvals} approved`,conversation.comments.length && `${conversation.comments.length} comments`].filter(Boolean).join(', ') || 'No review decisions';
}
const stateOf=(item:PullLogItem)=>item.state==='merged'?'Merged':item.state==='closed'?'Closed':item.draft?'Draft':'Open';

/** Poll while the repository log is visible. Store only observed state, never PR bodies, comments, or credentials. */
export function PullRequestLog({folderId}:{folderId:string}) {
  const [page,setPage]=useState(1);
  const [data,setData]=useState<PullLogPage>();
  const [error,setError]=useState('');
  const [checked,setChecked]=useState('');
  const [busy,setBusy]=useState(false);
  const [revision,refresh]=useState(0);
  const loading=useRef(false);
  useEffect(()=>{
    let live=true;
    loading.current=false;
    const load=async(force:boolean)=>{
      if(loading.current)return;
      loading.current=true;setBusy(true);
      try {
        const next=await invoke('github.pr.log',{folderId,page,refresh:force});
        if(!live)return;
        setData(next);setError('');setChecked(new Date().toISOString());refresh(value=>value+1);
      } catch(cause) {
        if(live)setError(cleanIpcError(cause));
      } finally {if(live){setBusy(false);loading.current=false;}}
    };
    setData(undefined);setChecked('');setError('');
    reload.current=()=>void load(true);
    void load(false);
    const stop=startActiveInterval(()=>void load(true),60_000);
    return ()=>{live=false;stop();};
  },[folderId,page]);
  const reload=useRef<()=>void>(()=>{});
  return <section className="pr-log" aria-label="Pull request log">
    <header><div><strong>{data?.repo??'Pull requests'}</strong>
      <small>{error?'Refresh unavailable':checked?`Checked ${exactTime(checked)} · Updates every minute while open`:'Reading pull requests…'}</small></div>
      <button type="button" className="icon-button" disabled={busy} aria-label="Refresh pull requests" title="Refresh pull requests" onClick={()=>reload.current()}><RefreshCw size={15}/></button>
    </header>
    {error && <ResourceState kind="error" message={data?'Showing the last successful read.':'Pull requests unavailable'} detail={error} onRetry={()=>reload.current()}/>}
    {!data && !error && <ResourceState kind="loading" label="Reading pull requests"/>}
    {data && <RepositoryLog key={data.repo} folderId={folderId} data={data} revision={revision}/>}
    {(page>1||data?.more) && <footer>
      <button type="button" disabled={page===1||busy} onClick={()=>setPage(n=>n-1)}><ChevronLeft size={14}/>Newer</button>
      <span>Page {page}</span>
      <button type="button" disabled={!data?.more||busy} onClick={()=>setPage(n=>n+1)}>Older<ChevronRight size={14}/></button>
    </footer>}
  </section>;
}

function RepositoryLog({folderId,data,revision}:{folderId:string;data:PullLogPage;revision:number}) {
  const key=`muster.pull-watches.v1:${folderId}:${data.repo}`;
  const [watches,setWatches]=useState(()=>readWatches(key));
  const [filter,setFilter]=useState('All');
  const [query,setQuery]=useState('');
  const [saveError,setSaveError]=useState(false);
  const [failed,setFailed]=useState<number[]>([]);
  const [extra,setExtra]=useState<Record<number,PullLogItem>>({});
  const watching=watches.map(w=>w.number).join(',');
  useEffect(()=>{
    try{localStorage.setItem(key,JSON.stringify(watches));setSaveError(false);}catch{setSaveError(true);}
  },[key,watches]);
  const observe=useCallback((number:number,entry:Observation)=>{
    setWatches(old=>old.map(w=>{
      if(w.number!==number)return w;
      const last=w.entries[0];
      if(last && last.sha===entry.sha && last.state===entry.state && last.checks===entry.checks && last.reviews===entry.reviews)return w;
      return {number,entries:[entry,...w.entries].slice(0,MAX_ENTRIES)};
    }));
  },[]);
  useEffect(()=>{
    let live=true;
    async function poll(){
      for(const number of watching.split(',').filter(Boolean).map(Number)){
        if(!live)return;
        try{
          const input={folderId,number,refresh:true};
          const pr=await invoke('github.pr.get',input);
          if(!live)return;
          const [checks,reviews]=await Promise.allSettled([invoke('github.pr.checks',input),invoke('github.pr.conversation',input)]);
          if(!live)return;
          const {title,state,draft,headRef,headSha,baseRef,author,url,updatedAt}=pr;
          setExtra(old=>({...old,[number]:{number,title,state,draft,headRef,headSha,baseRef,author,url,updatedAt}}));
          setFailed(old=>old.filter(n=>n!==number));
          observe(number,{at:new Date().toISOString(),sha:headSha,state:stateOf(pr),
            checks:checks.status==='fulfilled'?checksLabel(checks.value,headSha):'Checks unavailable',
            reviews:reviews.status==='fulfilled'?reviewsLabel(reviews.value):'Reviews unavailable'});
        }catch{if(live)setFailed(old=>old.includes(number)?old:[...old,number]);}
      }
    }
    void poll();
    return ()=>{live=false;};
  },[folderId,watching,revision,observe]);
  const items=new Map(data.items.map(item=>[item.number,item]));
  for(const watch of watches)if(extra[watch.number])items.set(watch.number,extra[watch.number]);
  const needle=query.trim().toLowerCase();
  const visible=[...items.values()].filter(item=>{
    if(filter==='Watching' && !watches.some(w=>w.number===item.number))return false;
    if(filter!=='Watching' && filter!=='All' && stateOf(item)!==filter)return false;
    return !needle || [item.title,item.headRef,item.baseRef,item.author,'#'+item.number].some(field=>field.toLowerCase().includes(needle));
  }).sort((a,b)=>Number(watches.some(w=>w.number===b.number))-Number(watches.some(w=>w.number===a.number)));
  const unwatch=(number:number)=>setWatches(old=>old.filter(w=>w.number!==number));
  return <>
    <label className="pr-log-search"><Search size={14}/><input aria-label="Filter pull requests" placeholder="Title, number, branch or author" value={query} onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Escape')setQuery('');}}/></label>
    <div className="pr-log-filters" role="group" aria-label="Pull request state">
      {(data.openOnly?['All','Watching','Open','Draft']:['All','Watching','Open','Draft','Merged','Closed']).map(name=><button type="button" key={name} aria-pressed={filter===name} onClick={()=>setFilter(name)}>{name}{name==='Watching' && watches.length?` ${watches.length}`:''}</button>)}
    </div>
    {saveError && <p role="alert">Watch history could not be saved on this computer.</p>}
    {data.openOnly && <small>This host lists open requests only.</small>}
    {watches.length>=MAX_WATCHES && <small>Stop watching a request to add another.</small>}
    {watches.filter(w=>!items.has(w.number)).map(w=><div key={w.number} className="pr-log-missing">#{w.number} · {failed.includes(w.number)?'Unavailable':'Checking…'} <button type="button" onClick={()=>unwatch(w.number)}>Stop watching</button></div>)}
    {!visible.length && <p className="pr-log-empty">{filter==='Watching'?'Use the bell beside a pull request to follow it.':'No matching pull requests on this page.'}</p>}
    {visible.map(item=>{
      const watch=watches.find(w=>w.number===item.number);
      const label=watch?`Stop watching #${item.number}`:`Watch #${item.number}`;
      return <article key={item.number} className="pr-log-item">
        <div className="pr-log-entry">
          <button type="button" className="pr-log-open" onClick={()=>data.openOnly ? openPullRequestTab(folderId,item.number,item.title) : openPullResource(folderId,item.number,item.title,item.url)}>
            <PrStateIcon state={item.state} draft={item.draft} size={17}/>
            <span><strong>{item.title}</strong><small>#{item.number} · {stateOf(item)}{item.author && ' · '+item.author}</small>
            <small title={item.headRef}>{item.headRef}{item.baseRef && ' → '+item.baseRef}</small></span>
          </button>
          <button type="button" className="icon-button" aria-pressed={!!watch} title={label} aria-label={label} disabled={!watch && watches.length>=MAX_WATCHES}
            onClick={()=>watch?unwatch(item.number):setWatches(old=>[{number:item.number,entries:[]},...old])}>
            {watch?<BellRing size={16}/>:<Bell size={16}/>}
          </button>
        </div>
        {watch && <>
          {failed.includes(item.number) && <small role="alert">Refresh failed. Last observation retained.</small>}
          {watch.entries.length ? <details className="pr-observations">
            <summary>{watch.entries[0].checks} · {watch.entries[0].reviews}</summary>
            <ol>{watch.entries.map(entry=><li key={entry.at}>
              <time dateTime={entry.at}>{exactTime(entry.at)}</time>
              <span>{entry.state} · {entry.sha.slice(0,7)} · {entry.checks} · {entry.reviews}</span>
            </li>)}</ol>
          </details> : !failed.includes(item.number) && <small>Checking reviews and CI…</small>}
        </>}
      </article>;
    })}
  </>;
}

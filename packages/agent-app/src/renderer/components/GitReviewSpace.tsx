import React, {useMemo, useState} from 'react';
import {ArrowLeft, ChevronRight, Folder, Search, X} from 'lucide-react';
import type {ChangedFile} from '../../shared/protocol';
import type {ReviewBaseline} from '../../shared/domains/review-protocol';
import {DiffView} from './DiffView';
import {FileTypeIcon} from './FileTypeIcon';
import {GitCounts} from './GitStatus';
import {ResourceState} from './ResourceState';
import {ReviewBaselineMenu} from './ReviewBaselineMenu';
import './git-review-space.css';

interface Directory {folders: Map<string,Directory>; files:ChangedFile[]}
const directory=():Directory=>({folders:new Map(),files:[]});
function tree(files:ChangedFile[]) {
  const root=directory();
  for(const file of files) {
    let parent=root;
    for(const part of file.path.split('/').slice(0,-1)) {
      if(!parent.folders.has(part))parent.folders.set(part,directory());
      parent=parent.folders.get(part)!;
    }
    parent.files.push(file);
  }
  return root;
}

interface Props {
  folderId:string; files:ChangedFile[]; baseline:ReviewBaseline; onBaseline(next:ReviewBaseline):void;
  onClose():void; onRetry():void; loading:boolean; error?:string; truncated?:boolean;
}

export function GitReviewSpace({folderId,files,baseline,onBaseline,onClose,onRetry,loading,error,truncated}:Props) {
  const [query,setQuery]=useState('');
  const [selected,select]=useState('');
  const needle=query.trim().toLowerCase();
  const matches=useMemo(()=>files.filter(f=>!needle || f.path.toLowerCase().includes(needle) || f.previousPath?.toLowerCase().includes(needle))
    .sort((a,b)=>a.path.localeCompare(b.path)),[files,needle]);
  const root=useMemo(()=>tree(matches),[matches]);
  const path=matches.find(f=>f.path===selected)?.path ?? matches[0]?.path;
  const render=(dir:Directory):React.ReactNode=><>
    {[...dir.folders].map(([name,child])=><details key={name} open>
      <summary><ChevronRight size={13}/><Folder size={14}/><span>{name}</span></summary>
      <div className="git-review-nested">{render(child)}</div>
    </details>)}
    {dir.files.map(file=><button key={file.path} type="button" className="git-review-file" title={file.path}
      aria-current={file.path===path?'true':undefined} onClick={()=>select(file.path)}>
      <FileTypeIcon path={file.path}/><span>{file.path.split('/').pop()}</span>
      <GitCounts adds={file.adds} dels={file.dels}/>
    </button>)}
  </>;
  return <section className="git-review-space" aria-label="Review changes">
    <header>
      <button type="button" aria-label="Back to changes" onClick={onClose}><ArrowLeft size={14}/>Changes</button>
      <ReviewBaselineMenu folderId={folderId} value={baseline} onChange={onBaseline}/>
    </header>
    <div className="git-review-columns">
      <nav aria-label="Changed file tree">
        <label><Search size={14}/><input type="text" aria-label="Filter changed files" placeholder="Filter files" value={query}
          onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{
            if(event.key==='Escape' && query){event.stopPropagation();setQuery('');}
          }}/>
          {query && <button type="button" aria-label="Clear filter" onClick={()=>setQuery('')}><X size={13}/></button>}
        </label>
        <div className="git-review-count" role="status">{needle?`${matches.length} of `:''}{files.length} {files.length===1?'file':'files'}{truncated?' · Partial list':''}</div>
        <div className="git-review-folders" key={needle}>{render(root)}</div>
      </nav>
      <div className="git-review-content">
        {error ? <ResourceState kind="error" message="Could not read changes" detail={error} onRetry={onRetry}/>
          : loading ? <ResourceState kind="loading" label="Reading changes"/>
          : !path ? <ResourceState kind="empty" message={needle?'No matching files.':'No changes against this base.'}/>
          : <DiffView key={path} tab={{id:`review:${folderId}:${path}`,kind:'diff',folderId,path,title:path,reviewBaseline:baseline}}
            review={{files:matches,select,close:onClose}}/>}
      </div>
    </div>
  </section>;
}

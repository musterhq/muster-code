import React, {useId, useState} from 'react';
import {Globe, Search, X} from 'lucide-react';
import {imeComposing} from '../ime';
import {openBrowserTab, openFile} from '../store';
import {addressFromQuery} from './ResourceAddMenu';
import {useFileSearch} from './FileSearch';
import {FileTypeIcon} from './FileTypeIcon';

export function WorkspaceSearch({folderId}:{folderId?:string}) {
  const [query,setQuery]=useState('');
  const [index,setIndex]=useState(0);
  const id=useId();
  const address=addressFromQuery(query);
  const search=useFileSearch(folderId,'',address?'':query);
  const entries=address ? [{path:address,name:address}] : query.trim()?search.result?.entries.filter(entry=>entry.kind==='file').slice(0,7)??[]:[];
  const active=Math.min(index,entries.length-1);
  const reset=()=>{setQuery('');setIndex(0);};
  const open=(path:string)=>{if(address)openBrowserTab(address);else if(folderId)void openFile(folderId,path);};
  return <div className="workspace-search">
    <label>
      <Search size={17} aria-hidden="true"/>
      <input type="text" role="combobox" aria-label="Open file or URL" placeholder={folderId?'Search files or enter a URL':'Enter a URL'}
        aria-expanded={!!entries.length} aria-controls={entries.length?id:undefined} aria-activedescendant={active>=0?id+active:undefined}
        spellCheck={false} autoComplete="off" maxLength={256} value={query} onChange={event=>{setQuery(event.target.value);setIndex(0);}}
        onKeyDown={event=>{
          if(imeComposing(event))return;
          if(event.key==='Escape' && query){event.preventDefault();event.stopPropagation();reset();}
          if(!entries.length)return;
          if(event.key==='Enter'){event.preventDefault();open(entries[active].path);}
          if(event.key==='ArrowDown'||event.key==='ArrowUp'){
            event.preventDefault();
            const next=(active+(event.key==='ArrowDown'?1:-1)+entries.length)%entries.length;
            setIndex(next);document.getElementById(id+next)?.scrollIntoView({block:'nearest'});
          }
        }}/>
      {query && <button type="button" aria-label="Clear search" onClick={reset}><X size={15}/></button>}
    </label>
    {entries.length>0 ? <div id={id} role="listbox" aria-label="Matching resources">
      {entries.map((entry,i)=><button type="button" role="option" aria-selected={active===i} key={entry.path} id={id+i} onClick={()=>open(entry.path)}>
        {address?<Globe size={15}/>:<FileTypeIcon path={entry.path}/>}<span>{entry.path}</span>
      </button>)}
    </div> : query.trim() && <div className="workspace-search-message" role="status">
      {!folderId?'Enter a website address.':search.error?<button type="button" onClick={search.retry}>Search failed · Retry</button>:search.result?'No files found':'Finding files…'}
    </div>}
  </div>;
}

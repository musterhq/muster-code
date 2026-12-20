// Multi-key review adapted from ChatComposer and PastedSecretChips (7d83e0ca).
// Copyright (c) 2026 T3 Tools Inc. MIT — see licenses/t3code-MIT.txt.
import React, {useEffect, useRef, useState} from 'react';
import {invoke} from '../bridge';

// Keep values out of React state, rendered attributes, draft persistence and error messages.
// Never import the remainder of a suspicious paste automatically (e.g. a multiline key).
const sensitive = /(?:token|secret|key|password|passwd|credential|authorization|private|access[_-]?id|connection[_-]?string|database[_-]?url)$/i;
const opaque = /(?:-----BEGIN [\w ]*PRIVATE KEY-----|\bBearer\s+\S+|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza)[\w-]{12,}|:\/\/[^/\s]+:[^/\s]+@)/i;
function assignments(text: string) {
  const keys: {name:string; value:string}[]=[];
  for (const line of text.split(/\r?\n/)) {
    const pair=/^\s*(?:export\s+)?["']?([a-z][\w.-]*)["']?\s*[:=]\s*(.+?)\s*$/i.exec(line);
    if (!pair || !sensitive.test(pair[1])) continue;
    const name=pair[1].toUpperCase();
    const value=pair[2].replace(/^(["'])(.*)\1$/,'$2');
    keys.push({name,value});
  }
  if (!keys.length && opaque.test(text)) keys.push({name:'Unidentified key',value:''});
  return keys;
}

export function usePastedKeys(scope:string, projectId?:string) {
  const values=useRef(new Map<number,string>());
  const sequence=useRef(0);
  const lock=useRef<number|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [rows,setRows]=useState<{id:number;name:string}[]>([]);
  useEffect(()=>{
    setRows([]); setMessage(''); setBusy(false); lock.current=null;
    return ()=>{values.current.clear();};
  },[scope,projectId]);
  const intercept=(event:React.ClipboardEvent<HTMLTextAreaElement>)=>{
    const keys=assignments(event.clipboardData?.getData?.('text/plain')??'');
    if (!keys.length) return false;
    event.preventDefault(); event.stopPropagation();
    if (lock.current) return true;
    const next=keys.map(({name,value})=>{
      const id=++sequence.current;
      values.current.set(id,value);
      return {id,name};
    });
    setRows(prior=>[...prior,...next]);setMessage('');return true;
  };
  const remove=(id:number)=>{values.current.delete(id);setRows(list=>list.filter(row=>row.id!==id));};
  const save=async(id:number,name:string)=>{
    if (!projectId || lock.current || !values.current.has(id)) return;
    lock.current=id;setBusy(true);setMessage('');
    try {
      const vault=await invoke('project.secrets.list',{projectId});
      const value=values.current.get(id);
      if (!value) return;
      if (!vault.secureStorage) {setMessage('Secure storage is unavailable. Nothing saved.');return;}
      if (vault.secrets.some(entry=>entry.name===name)) {setMessage('Already saved. Manage replacements in Project secrets.');return;}
      await invoke('project.secrets.save',{projectId,name,value});
      if (values.current.has(id)) remove(id);
    } catch { if(values.current.has(id)) setMessage('Could not save this key. Check project permissions.'); }
    finally { if (lock.current===id) {lock.current=null;setBusy(false);} }
  };
  const review=rows.length>0 && <div role="group" aria-label="Review pasted keys" className="pasted-keys">
    <p>Paste withheld. {projectId?'Save selected keys in this project’s encrypted storage.':'Open a project chat to save keys.'} No text was inserted.</p>
    {rows.map(({id,name})=>{
      const duplicate=rows.some(row=>row.id!==id && row.name===name);
      const valid=/^[A-Z][A-Z0-9_]{1,63}$/.test(name) && /^\S{1,4096}$/.test(values.current.get(id)??'');
      return <div key={id}><strong>{name}</strong>{duplicate?'Duplicate':!valid?'Review separately':null}
        {projectId && <button type="button" aria-label={`Save ${name} to project`} disabled={duplicate||!valid||busy} onClick={()=>void save(id,name)}>Save</button>}
        <button type="button" aria-label={`Remove ${name}`} disabled={busy} onClick={()=>remove(id)}>Remove</button>
      </div>;
    })}
    {message && <p role="status">{message}</p>}
    <button type="button" disabled={busy} aria-label="Discard key review" onClick={()=>{values.current.clear();setRows([]);}}>Discard all</button>
  </div>;
  return {intercept,review};
}

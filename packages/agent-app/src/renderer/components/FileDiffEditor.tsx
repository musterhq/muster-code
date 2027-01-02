import React,{useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {Check,ChevronsUpDown,ChevronsDownUp,Undo2} from 'lucide-react';
import {codeLanguageFromPath} from './codeLanguage';
import {useHighlightedTokens} from './HighlightedCode';
import {inlineWordSpans,layerSpans} from '../diffModel';
import {collapseEditor,createdFileModel,editorFromFile,editorFromPatch,fileEditorTexts,hunkStarts,type EditorLine,type EditorModel,type EditorRow} from '../diffEditorModel';
import {cumulativeFromHunks} from '../inlineFileDiffModel';
import {useReviewHunks} from '../useReviewHunks';
import {normalizeChange} from '../patchModel';
import {invoke} from '../bridge';
import {keepHunks,keptFor,latestBaseline,refreshReviewChanges,refreshRunMarks,useChatBaselines,useReviewChanges,useRunMarks} from '../reviewState';
import type {ReviewFileDiff} from '../../shared/domains/review-protocol';
import {DiffStat} from './DiffStat';
import {useDiffPreferences} from '../diff-preferences';
import './file-diff-editor.css';

/** Review actions for one file against the latest agent turn's baseline (Cursor Accept/Reject). */
export interface EditorReview {
  busy: boolean;
  /** The agent is still writing: actions show but are disabled with a reason. */
  locked?: string;
  onKeep: (hunkIds: string[]) => void;
  onUndo: (hunkId: string) => void;
  onUndoAll: () => void;
  notice?: string;
}

/** Per-line extras (GIT-12 PR review threads): content rendered under a line, and an optional "add comment" affordance. */
export interface DiffLineExtras {
  /** Rendered directly below the row (e.g. a review thread); null for nothing. */
  render(row: EditorLine): React.ReactNode;
  /** When set, each numbered row offers a small "+" button that calls this. `shiftKey`: Shift-click extends a range (#1331). */
  onAdd?(row: EditorLine, how: {shiftKey: boolean}): void;
  addLabel?: string;
}

/** Rows painted before "Show all" in a fully expanded long file. */
const ROW_PAGE=1500;

/**
 * Cursor-style inline diff: the file itself (syntax colour for its extension,
 * the file's own line numbers, editor metrics), with removed lines woven in
 * above their replacements, added lines tinted, word-level emphasis on edited
 * lines and a coloured bar on each change block's gutter edge. Unchanged code
 * folds to "⋯ N unchanged lines" rows that open in place. With `review`, each
 * change block gets a floating Undo / Keep pill; without it there are no
 * actions at all (never inert ones).
 */
export function DiffEditorView({model,path,review,maxHeight=480,label,fold,wrap=true,folderId,lineExtras}:{model:EditorModel;path:string;review?:EditorReview;maxHeight?:number|null;label?:string;/** Fold unchanged runs to "⋯ N unchanged lines". Default: the "Inline diff length" setting (Full file shows everything). */fold?:boolean;/** Soft-wrap long lines instead of scrolling sideways. */wrap?:boolean;folderId?:string;/** Review threads / add-comment affordances per line (PR review). */lineExtras?:DiffLineExtras}):React.ReactElement {
  const preferences=useDiffPreferences(folderId);
  const folding=fold??!preferences.fullFile;
  const [open,setOpen]=useState<ReadonlySet<string>>(()=>new Set());
  const [tall,setTall]=useState(false);
  const [all,setAll]=useState(false),[overflow,setOverflow]=useState(false);
  const scroll=useRef<HTMLDivElement>(null);
  const rows=useMemo(()=>folding?collapseEditor(model,open):model.lines,[model,open,folding]);
  // Open with the first change in view (three lines of lead-in), as an editor jumping to a diff does.
  const scrolled=useRef(false);
  useLayoutEffect(()=>{
    const el=scroll.current;if(!el||scrolled.current)return;
    const first=el.querySelector<HTMLElement>('[data-hunk-start]');if(!first)return;
    scrolled.current=true;
    const lead=first.offsetHeight*3;
    if(first.offsetTop-lead>0&&first.offsetTop+first.offsetHeight>el.clientHeight)el.scrollTop=first.offsetTop-lead;
  });
  // Expand is offered only when the view actually clips the file.
  useLayoutEffect(()=>{const el=scroll.current;if(el)setOverflow(tall||el.scrollHeight>el.clientHeight+1);});
  // Highlight every known line once (hidden ones too) so expanding a gap needs no second pass.
  const known=useMemo(()=>{const lines=model.lines.flatMap(row=>row.kind==='gap'?[]:[row]);return {lines,index:new Map(lines.map((row,index)=>[row,index]))};},[model]);
  const highlighted=useHighlightedTokens(useMemo(()=>known.lines.map(row=>row.text).join('\n'),[known]),codeLanguageFromPath(path),80);
  const words=useMemo(()=>inlineWordSpans(known.lines.map(row=>({kind:row.kind==='deleted'?'del':row.added?'add':'context',text:row.text}))),[known]);
  const starts=useMemo(()=>hunkStarts(rows),[rows]);
  const hunks=new Map(model.hunks.map((hunk,index)=>[hunk.id,{...hunk,index}]));
  const visible=all?rows:rows.slice(0,ROW_PAGE);
  const disabled=!review||review.busy||!!review.locked;
  const paint=(row:Exclude<EditorRow,{kind:'gap'}>,key:React.Key,hunkStart?:string)=>{
    const at=known.index.get(row)??-1;
    const tokens=at>=0&&highlighted?.sourceLines[at]===row.text?highlighted.rows[at]:undefined;
    const segments=layerSpans(row.text,tokens,at>=0?words.spans[at]:undefined);
    const kind=row.kind==='deleted'?'del':row.added?'add':'context';
    const hunk=hunkStart?hunks.get(hunkStart):undefined;
    const extra=lineExtras?.render(row);
    const line=<div key={key} className={`inline-diff-row is-${kind}${hunk&&review?' has-hunk-actions':''}`} role="row" data-hunk-start={hunkStart} data-line={row.kind==='line'?row.line??undefined:undefined}>
      <span className="fde-num" role="cell">{row.line??''}{lineExtras?.onAdd&&row.line!=null&&<button type="button" className="fde-line-add" aria-label={`${lineExtras.addLabel??'Comment on line'} ${row.line}`} title={lineExtras.addLabel??'Comment on this line'} onClick={event=>lineExtras.onAdd!(row,{shiftKey:event.shiftKey})}>+</button>}</span>
      <span className="fde-mark" role="cell" aria-label={kind==='add'?'added':kind==='del'?'removed':undefined}>{kind==='add'?'+':kind==='del'?'−':''}</span>
      <code className="fde-code" role="cell">{segments.length?segments.map((segment,index)=>segment.changed||segment.color
        ?<span key={index} className={segment.changed?'diff-char':undefined} style={segment.color?{color:segment.color}:undefined}>{segment.text}</span>
        :<React.Fragment key={index}>{segment.text}</React.Fragment>):' '}</code>
      {hunk&&review&&<span className="fde-hunk-actions" role="group" aria-label={`Change ${hunk.index+1} of ${model.hunks.length}`}>
        <button type="button" disabled={disabled} title={review.locked??'Revert this change'} onClick={()=>review.onUndo(hunk.id)}><Undo2 size={11} aria-hidden="true"/>Undo</button>
        <button type="button" className="is-primary" disabled={disabled} title={review.locked??'Keep this change'} onClick={()=>review.onKeep([hunk.id])}><Check size={11} aria-hidden="true"/>Keep</button>
      </span>}
    </div>;
    return extra?<React.Fragment key={key}>{line}<div className="fde-line-extra" role="row"><div role="cell">{extra}</div></div></React.Fragment>:line;
  };
  const scrollStyle=maxHeight&&!tall?{maxHeight}:undefined;
  return <div className={`fde${wrap?' is-wrap':''}`} role="table" aria-label={label??`Changes in ${path}`}>
    {review?.notice&&<div className="fde-notice" role="alert">{review.notice}</div>}
    <div className="fde-scroll" ref={scroll} style={scrollStyle}><div className="fde-body">
      {visible.map((row,index)=>{
        if(row.kind!=='gap')return paint(row,index,starts.get(index));
        const text=row.count!=null?`${row.count.toLocaleString('en-US')} unchanged ${row.count===1?'line':'lines'}`:'Unchanged lines not in this patch';
        return row.lines
          ?<button key={row.key} type="button" className="fde-gap" role="row" title="Show these lines" onClick={()=>setOpen(previous=>new Set([...previous,row.key]))}><span>⋯</span>{text}</button>
          :<div key={row.key} className="fde-gap is-static" role="row"><span>⋯</span>{text}</div>;
      })}
      {!rows.length&&<div className="fde-empty" role="status">No line changes.</div>}
    </div></div>
    {(rows.length>visible.length||(maxHeight&&overflow))&&<div className="fde-foot">
      {rows.length>visible.length&&<button type="button" onClick={()=>setAll(true)}>Show all {rows.length.toLocaleString('en-US')} rows</button>}
      {maxHeight&&overflow&&<button type="button" className="fde-tall" aria-pressed={tall} onClick={()=>setTall(value=>!value)}>{tall?<ChevronsDownUp size={12} aria-hidden="true"/>:<ChevronsUpDown size={12} aria-hidden="true"/>}{tall?'Collapse':'Expand'}</button>}
    </div>}
  </div>;
}

/** A patch as an editor model (Codex add/delete bodies are whole files and are normalised first). */
export function patchEditorModel(text:string,path:string,kind?:string):EditorModel {
  const patch=normalizeChange({path:path||'file',diff:text,...(kind?{kind}:{})})?.patch??text;
  return editorFromPatch(patch);
}

/**
 * The latest turn's review for one file, when the folder has an agent-turn baseline:
 * cumulative hunks between the baseline and the file on disk, with Keep/Undo wired
 * to review.keep / review.undoHunk / review.undoFile. Undefined otherwise, and when
 * the file on disk no longer differs from the baseline at all.
 */
export function useFileReview({chatId,folderId,path,enabled,running}:{chatId:string;folderId?:string;path?:string;enabled:boolean;running:boolean}):{model:EditorModel;review:EditorReview;diff:ReviewFileDiff}|undefined {
  const turns=useChatBaselines(enabled&&folderId?chatId:undefined,running?'running':'settled');
  const turn=enabled?latestBaseline(turns,folderId):undefined;
  const marks=useRunMarks(turn?.runId);
  const [diff,setDiff]=useState<ReviewFileDiff>();
  const [reload,setReload]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState<string>();
  useEffect(()=>{
    if(!turn?.treeSha||!folderId||!path){setDiff(undefined);return;}
    let live=true;
    invoke('review.fileDiff',{folderId,path,baseline:{runId:turn.runId}}).then(value=>{if(live)setDiff(value??undefined);},()=>{if(live)setDiff(undefined);});
    return()=>{live=false;};
  },[turn?.runId,turn?.treeSha,folderId,path,reload,running]);
  const kept=useMemo(()=>keptFor(marks,path??''),[marks,path]);
  // The hunks come from the diff worker for a big file; Keep only re-filters them.
  const diffable=diff&&!diff.binary&&!diff.truncated?diff:undefined;
  const hunks=useReviewHunks(diffable?.before,diffable?.after);
  const model=useMemo(()=>{
    if(!hunks.value)return undefined;
    const cumulative=cumulativeFromHunks(hunks.value.after,hunks.value.hunks,kept);
    // Every hunk kept: the file reads as plain source again (no tint, no Keep/Undo), still from the review.
    return cumulative.state==='unavailable'?undefined:editorFromFile(cumulative.rows);
  },[hunks.value,kept]);
  if(!turn||!folderId||!path||!diff||!diffable||!model)return undefined;
  // #1367: nothing of the turn is left in this file on disk (undone, or reset outside Muster): there is nothing to review,
  // and the card shows the edit as it was recorded instead of today's file with no change.
  if(diffable.before===diffable.after)return undefined;
  const baseline={runId:turn.runId};
  const guarded=async(action:()=>Promise<void>)=>{setBusy(true);try{await action();}catch(cause){setNotice(cause instanceof Error?cause.message:String(cause));}finally{setBusy(false);setReload(value=>value+1);void refreshRunMarks(turn.runId);void refreshReviewChanges(folderId,baseline);}};
  const settle=(result:{stale?:boolean})=>setNotice(result.stale?'This file changed after the review was read, so nothing was undone. It has been refreshed.':undefined);
  return {model,diff,review:{
    // While a newer diff of this file is still in flight, the hunks on screen may be stale: no Keep/Undo until it lands.
    busy:busy||hunks.pending,notice,...(running?{locked:'The agent is still editing this file'}:{}),
    onKeep:hunkIds=>void guarded(async()=>{await keepHunks(turn.runId,path,hunkIds);setNotice(undefined);}),
    onUndo:hunkId=>void guarded(async()=>settle(await invoke('review.undoHunk',{folderId,path,baseline,hunkId,expectedAfterHash:diff.afterHash}))),
    onUndoAll:()=>void guarded(async()=>settle(await invoke('review.undoFile',{folderId,path,baseline,expectedAfterHash:diff.afterHash}))),
  }};
}

/**
 * When no review applies: read the file from disk and show all of it with the edit
 * in place. `stale` means the file changed after these patches (they no longer apply
 * in reverse), so the caller falls back to the patch's own lines and says so.
 */
export function useFileWithEdits({folderId,path,edit,patches,later=[],deleted=false,created=false,enabled}:{folderId?:string;path?:string;edit?:{chatId:string;itemId:string};patches:readonly string[];later?:readonly string[];deleted?:boolean;created?:boolean;enabled:boolean}):{model?:EditorModel;stale:boolean;loading:boolean} {
  const [source,setSource]=useState<{key:string;text:string|null}>();
  const key=patches.join('\u0000'),laterKey=later.join('\u0000');
  // A file the edit created is whole in its own patches: no read, and it opens even when the file is gone now.
  const ownModel=useMemo(()=>enabled&&created?createdFileModel(patches):undefined,[enabled,created,key]);
  const reading=enabled&&!ownModel;
  const requestKey=JSON.stringify([folderId,path,edit?.chatId,edit?.itemId,key,laterKey,deleted]);
  const text=source?.key===requestKey?source.text:undefined;
  useEffect(()=>{
    if(!reading||(!folderId&&!edit)||!path||!patches.length){setSource(undefined);return;}
    if(deleted){setSource({key:requestKey,text:''});return;}
    let live=true;setSource(undefined);
    const read=folderId?invoke('files.read',{folderId,path}):invoke('files.chatEdit',{...edit!,path});
    read.then(value=>{if(live)setSource({key:requestKey,text:value&&!value.truncated&&typeof value.text==='string'?value.text:null});},()=>{if(live)setSource({key:requestKey,text:null});});
    return()=>{live=false;};
  },[reading,requestKey]);
  const texts=useMemo(()=>reading&&typeof text==='string'?fileEditorTexts(text,patches,{later}):undefined,[reading,text,key,laterKey]);
  // A big file is diffed in the diff worker; until it lands this reads as loading, never as stale.
  const hunks=useReviewHunks(texts?.before,texts?.after);
  const current=hunks.value&&texts&&hunks.value.before===texts.before&&hunks.value.after===texts.after?hunks.value:undefined;
  const readModel=useMemo(()=>{
    if(!current)return undefined;
    const cumulative=cumulativeFromHunks(current.after,current.hunks);
    return cumulative.state==='unavailable'?undefined:editorFromFile(cumulative.rows);
  },[current]);
  const model=ownModel??readModel;
  const diffing=!!texts&&!current;
  return {model,stale:reading&&text!==undefined&&!diffing&&!model,loading:(reading&&text===undefined&&!!patches.length)||diffing};
}

/** Keep all / Undo all for a reviewed file, shown above its editor (the row above already names the file). */
export function DiffEditorActions({review}:{review:EditorReview}):React.ReactElement {
  const disabled=review.busy||!!review.locked;
  return <div className="fde-head is-actions">
    <span className="fde-head-label">Review changes</span>
    <span className="fde-head-actions">
      <button type="button" disabled={disabled} title={review.locked??'Revert every change in this file'} onClick={review.onUndoAll}><Undo2 size={12} aria-hidden="true"/>Undo all</button>
      <button type="button" className="is-primary" disabled={disabled} title={review.locked??'Keep every change in this file'} onClick={()=>review.onKeep(['*'])}><Check size={12} aria-hidden="true"/>Keep all</button>
    </span>
  </div>;
}

export interface FilePatchView {label?:string;diff:string;adds:number;dels:number;/** #1367: the file before and after this edit, when the provider reported them. */before?:string;after?:string}

/**
 * #1367: the edit as recorded, when every patch carries the file's before and after texts: the first patch's before
 * against the last one's after, diffed like a review. It never reads the disk, so a card keeps its diff after the
 * files change or are reset. Undefined when any patch lacks its texts.
 */
export function useStoredEdit(patches:readonly FilePatchView[],enabled:boolean):{model?:EditorModel;stored:boolean;loading:boolean} {
  const first=patches[0],last=patches.at(-1);
  const stored=enabled&&patches.length>0&&patches.every(patch=>typeof patch.before==='string'&&typeof patch.after==='string');
  const hunks=useReviewHunks(stored?first!.before:undefined,stored?last!.after:undefined);
  const model=useMemo(()=>{
    if(!stored||!hunks.value||hunks.value.before!==first!.before||hunks.value.after!==last!.after)return undefined;
    const cumulative=cumulativeFromHunks(hunks.value.after,hunks.value.hunks);
    return cumulative.state==='unavailable'?undefined:editorFromFile(cumulative.rows);
  },[stored,hunks.value,first?.before,last?.after]);
  const current=!!hunks.value&&hunks.value.before===first?.before&&hunks.value.after===last?.after;
  return {model,stored,loading:stored&&!current};
}
/**
 * One file's change as an editor: the live review when given; otherwise the whole
 * file as this edit left it, read from disk with the chat's later edits undone and
 * this edit's patches woven back in; otherwise the patches' own lines, labelled.
 */
export function FileChangeView({path,kind,target,edit,patches,later,reviewed,truncated=false,onReview,maxHeight}:{path:string;kind?:string;/** The file in a chat folder, under its name now. */target?:{folderId:string;path:string};/** The edit row this shows; `readPath` is the file's name now when it is outside every folder. */edit?:{chatId:string;itemId:string;readPath?:string};patches:readonly FilePatchView[];/** Patches the chat applied to this file after this edit, oldest first (`laterEdits`). */later?:readonly string[];reviewed?:{model:EditorModel;review:EditorReview};truncated?:boolean;onReview?:()=>void;/** null: no inner scroll (a pane that scrolls itself). */maxHeight?:number|null}):React.ReactElement {
  const diffs=useMemo(()=>patches.map(patch=>normalizeChange({path:path||'file',diff:patch.diff,...(kind?{kind}:{})})?.patch??patch.diff),[patches,path,kind]);
  const laterDiffs=useMemo(()=>(later??[]).map(diff=>normalizeChange({path:path||'file',diff})?.patch??diff),[later,path]);
  const request=edit?{chatId:edit.chatId,itemId:edit.itemId}:undefined;
  // #1367: an edit with its own before and after texts is drawn from them; only an edit without them reads today's file.
  const recorded=useStoredEdit(patches,!reviewed&&!truncated);
  const file=useFileWithEdits({folderId:target?.folderId,path:target?.path??edit?.readPath??path,edit:request,patches:diffs,later:laterDiffs,deleted:kind==='delete',created:kind==='add',enabled:!reviewed&&!recorded.stored&&!!(target||edit)&&!truncated});
  const name=path.split('/').filter(Boolean).at(-1)??path;
  if(reviewed)return <div className="fde-card">{reviewed.model.hunks.length>0&&<DiffEditorActions review={reviewed.review}/>}<DiffEditorView model={reviewed.model} path={path} folderId={target?.folderId} review={reviewed.review} maxHeight={maxHeight}/></div>;
  if(recorded.model)return <DiffEditorView model={recorded.model} path={path} folderId={target?.folderId} maxHeight={maxHeight}/>;
  if(recorded.loading)return <div className="fde-loading" role="status">Reading {name}…</div>;
  if(file.model)return <DiffEditorView model={file.model} path={path} folderId={target?.folderId} maxHeight={maxHeight}/>;
  if(file.loading)return <div className="fde-loading" role="status">Reading {name}…</div>;
  if(!patches.length)return <p className="fde-note" role="status">The provider did not include a patch for this file.{onReview&&<> <button type="button" className="fde-link" onClick={onReview}>Open the Diff tab</button></>}</p>;
  return <div className="fde-stack">
    {file.stale&&<p className="fde-note" role="note">The full file for {name} could not be verified against this edit. Only the recorded patch is shown.</p>}
    {truncated&&<p className="fde-note" role="note">This patch was larger than the transcript keeps; the end is not shown.{onReview&&<> <button type="button" className="fde-link" onClick={onReview}>Open the full diff</button></>}</p>}
    {patches.map((patch,index)=><React.Fragment key={index}>
      {patch.label&&<div className="fde-edit-label"><span>{patch.label}</span><DiffStat adds={patch.adds} dels={patch.dels}/></div>}
      <DiffEditorView model={editorFromPatch(diffs[index])} path={path} folderId={target?.folderId} maxHeight={maxHeight}/>
    </React.Fragment>)}
  </div>;
}

/**
 * Per-file counts of the latest turn as the review host sees them now (undone hunks drop out, kept
 * ones stay changes): the same source as the header's change count. Keyed by folder-relative path;
 * undefined when the folder has no agent-turn baseline (then the provider patches are the counts).
 */
export function useTurnReviewCounts({chatId,folderId,enabled,stamp}:{chatId?:string;folderId?:string;enabled:boolean;stamp?:string}):Map<string,{adds:number;dels:number}>|undefined {
  const turns=useChatBaselines(enabled&&folderId?chatId:undefined,stamp);
  const turn=enabled?latestBaseline(turns,folderId):undefined;
  const changes=useReviewChanges(turn?folderId:undefined,turn?{runId:turn.runId}:undefined).value;
  return useMemo(()=>changes?new Map(changes.files.map(file=>[file.path,{adds:file.adds,dels:file.dels}])):undefined,[changes]);
}

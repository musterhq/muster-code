import {downloadDeck} from '../project-studio/Authoring';
import { ReviewPane } from './ReviewPane';
import { workbook } from './draft-math';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  LockKeyhole, Search, MessageSquare, MessageSquarePlus, Pencil, Check,
  Mail,
  NotebookPen,
  Plus,
  Presentation,
  ScrollText,
  X,
} from 'lucide-react';
import type { Result, Space } from '../main/enterprise/session';

const types = {
  letter: { label: 'Letter', icon: Mail },
  report: { label: 'Report', icon: FileText },
  minutes: { label: 'Meeting minutes', icon: NotebookPen },
  email: { label: 'Email', icon: ScrollText },
  sheet: { label: 'Spreadsheet', icon: FileSpreadsheet },
  slides: { label: 'Presentation', icon: Presentation },
};
type Kind = keyof typeof types;
type Draft = {
  id: string;
  kind: Kind;
  title: string;
  recipient: string;
  body: string;
  remarks: string;
  base: string;
  updated: string;
};
export type DraftSession = { draft: Draft; dirty: boolean };
const emptySlide = () => ({ title: '', body: '' });
const emptySheet = () => Array.from({ length: 12 }, () => Array(6).fill(''));
function initial(kind: Kind): Draft {
  return {
    id: '',
    kind,
    title: '',
    recipient: '',
    body:
      kind === 'sheet'
        ? JSON.stringify(emptySheet())
        : kind === 'slides'
          ? JSON.stringify([emptySlide()])
          : '',
    remarks: '',
    base: '',
    updated: '',
  };
}
function decode(value: string, kind: Kind) {
  if (!value) return kind === 'sheet' ? emptySheet() : [emptySlide()];
  const parsed = JSON.parse(value);
  if (!Array.isArray(parsed) || !parsed.length) return kind === 'sheet' ? emptySheet() : [emptySlide()];
  if (
    kind === 'sheet'
      ? !parsed.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === 'string'))
      : !parsed.every((slide) => typeof slide?.title === 'string' && typeof slide.body === 'string')
  )
    throw new Error('Invalid draft');
  return parsed;
}
const fileTypes = { pdf: 'PDF', docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' };
function extension(kind: Kind) {
  return kind === 'sheet' ? 'xlsx' : kind === 'slides' ? 'pptx' : 'docx';
}

export function Drafts({ space, cache,hidden=false,onOpenChange,project,initialFile,initialKind }: { initialFile?:string; initialKind?:Kind; project?:string; hidden?:boolean;onOpenChange?:(open:boolean)=>void;space: Space; cache: Map<string, DraftSession> }) {
  const workspace = space.id;
  const storage=project?JSON.stringify([workspace,project]):workspace;
  const [session, setSession] = useState<DraftSession | undefined>(() => cache.get(storage)??(initialKind?{draft:initial(initialKind),dirty:true}:undefined));
  useEffect(()=>{if(initialFile&&!cache.has(storage))void Promise.resolve().then(()=>{if(current.current)load(initialFile)})},[initialFile,storage]);
  const [list, setList] = useState<Draft[]>();
  const [history, setHistory] = useState<Draft[]>();
  const [past, setPast] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [copy, setCopy] = useState(false);
  const [panel,setPanel] = useState<'comments'|'edit'|'download'>();
  const panelRef=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(panel)panelRef.current?.showModal()},[panel]);
  const [query,setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [discard, setDiscard] = useState(false);
  const current = useRef(true);
  const form = useRef<HTMLFormElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const draft = session?.draft;
  const dirty = !!session?.dirty;
  const editing = !!session;
  const fileOpen=!!draft;
  React.useLayoutEffect(()=>{onOpenChange?.(fileOpen);return()=>onOpenChange?.(false)},[fileOpen,onOpenChange]);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
    };
  }, []);
  useEffect(() => {
    if (editing) return;
    let live = true;
    void read('drafts')
      .then((value) => {
        if (live) {
          setList(value);
          setError('');
        }
      })
      .catch(() => {
        if (live) {
          setList([]);
          setError('Couldn’t load your drafts. Refresh to try again.');
        }
      });
    return () => {
      live = false;
    };
  }, [space, editing]);
  useEffect(() => {
    if (discard || history) modal.current?.showModal();
  }, [discard, history]);
  useEffect(() => {
    if (editing) form.current?.scrollIntoView({ block: 'start' });
  }, [editing]);
  async function read(op: string, args: Record<string, string> = {}) {
    return ((await window.entry.run(op, { workspace,...(project&&(op==='drafts'||op==='saveDraft')?{project}:{}), ...args })) as Result).rows as Draft[];
  }
  function update(value: Draft, dirty = true) {
    const next = { draft: value, dirty };
    setSession(next);
    if (dirty) cache.set(storage, next);
    else cache.delete(storage);
    setNotice('');
    setError('');
  }
  function leave() {
    setPanel(undefined);
    cache.delete(storage);
    setSession(undefined);
    setDiscard(false);
    setCreating(false);
    setError('');
    setCopy(false);
    setNotice('');
    setList(undefined);
  }
  async function action(fn: () => Promise<void>, message: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch {
      if (current.current) setError(message);
    } finally {
      if (current.current) setBusy(false);
    }
  }
  function load(id: string, revision = '') {
    void action(async () => {
      const [value] = await read('loadDraft', { draft: id, revision });
      if (!current.current) return;
      if (value?.id !== id || !Object.hasOwn(types, value.kind)) throw new Error('Invalid draft');
      if (value.kind === 'sheet' || value.kind === 'slides') decode(value.body, value.kind);
      if (revision) setPast(value);
      else update(value, false);
    }, 'Couldn’t open this version. Refresh and try again.');
  }
  function save(asCopy = false, source = draft) {
    if (!source || !draft) return;
    const { kind, recipient, body, remarks } = source;
    const title = source.title.trim();
    if (!title || body.length > 50000) return;
    const fields = {
      kind,
      title,
      recipient,
      body,
      remarks,
      draft: asCopy ? '' : draft.id,
      base: asCopy ? '' : draft.base,
    };
    void action(async () => {
      try {
        const [saved] = await read('saveDraft', fields);
        if (!saved?.id || !saved.base) throw new Error('No saved version');
        if (!current.current) return;
        update({ ...source, ...saved, title, body, remarks, recipient }, false);
        setHistory(undefined);
        setPast(undefined);
        setCopy(false);
        setNotice(asCopy ? 'Copy saved.' : source === draft ? 'Draft saved.' : 'Restored as a new version.');
      } catch (e) {
        if (current.current && source !== draft) {
          setHistory(undefined);
          setPast(undefined);
          update({ ...source, id: draft.id, base: draft.base });
        }
        if (current.current) setCopy(!!draft.id);
        throw e;
      }
    }, 'Couldn’t save this version. Your changes are still here. Check your connection or save a separate copy.');
  }
  function exportFile(format: string) {
    if (!draft?.id || dirty) return;
    void action(async () => {
      if (format==='pptx' && draft.kind==='slides'){await downloadDeck(draft.body,draft.title);return}
      if (format==='xlsx' && draft.kind==='sheet') {
        await workbook(decode(draft.body,'sheet'),draft.title);
        if(current.current)setNotice('Workbook download requested.');
        return;
      }
      const saved = await window.entry.run('exportDraft', {
        workspace,
        draft: draft.id,
        revision: draft.base,
        format,
      });
      if (saved && current.current) setNotice('File saved.');
    }, 'Couldn’t export this version. Reopen the latest saved draft and try again.');
  }
  if (!draft)
    return (
      <section className="drafts draft-library">
        <div className="draft-heading">
          <span>
            <LockKeyhole />
            Private to you
          </span>
          {!!list?.length && (
            <button className="primary" disabled={busy} onClick={() => setCreating(!creating)}>
              {creating ? <X /> : <Plus />}
              {creating ? 'Cancel' : 'New draft'}
            </button>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {!list ? (
          <p role="status">Loading drafts…</p>
        ) : (
          (creating || !list.length) && (
            <>
              <h2>What would you like to create?</h2>
              <p>Export your work as Word, Excel or PowerPoint, or save any draft as a PDF.</p>
              <div className="draft-types">
                {(Object.keys(types) as Kind[]).map((kind) => {
                  const { label, icon: Icon } = types[kind];
                  return (
                    <button key={kind} disabled={busy} onClick={() => update(initial(kind))}>
                      <Icon />
                      {label}
                    </button>
                  );
                })}
              </div>
            </>
          )
        )}
        {!!list?.length && <>
          <label className="search-drafts"><Search/><input type="search" aria-label="Search drafts" placeholder="Search drafts" value={query} onChange={e=>setQuery(e.target.value)} /></label>
          <div className="draft-columns"><span>Name</span><span>Last edited</span></div>
          {!list.some(d=>d.title.toLowerCase().includes(query.trim().toLowerCase())) && <p>No matching drafts</p>}
        </>}
        {list?.filter(d=>d.title.toLowerCase().includes(query.trim().toLowerCase())).map((value) => {
          const Icon=types[value.kind]?.icon||FileText;
          return (
          <button key={value.id} className="draft-row" disabled={busy} onClick={() => load(value.id)}>
            <Icon className={'kind-'+value.kind}/>
            <span>{value.title}<small>{types[value.kind]?.label}</small></span>
            <time>{value.updated.slice(0,16).replace('T',' ')}</time><ChevronRight/>
          </button>
        )})}
      </section>
    );
  const native = extension(draft.kind);
  const isDeck=draft.kind==='slides';
  const goBack=()=>dirty?setDiscard(true):leave();
  const versions=()=>void action(async()=>{
    const versions=await read('draftHistory',{draft:draft.id});
    if(current.current)setHistory(versions);
  },'Couldn’t load version history.');
  const Icon=types[draft.kind].icon;
  const toolbar=<>
    <Icon className={'draft-icon kind-'+draft.kind}/>
    <input className="doc-rename" aria-label="File name" title={draft.title||'Name this draft'} placeholder={'Untitled '+types[draft.kind].label.toLowerCase()} value={draft.title} maxLength={140} disabled={busy}
      onChange={e=>update({...draft,title:e.target.value})}
      onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.currentTarget.blur()}}}/>
    {dirty?<button type="button" className="save-change" disabled={busy||!draft.title.trim()||draft.body.length>50000}
       title={draft.title.trim()?'Save a new version (⌘S)':'Name this draft before saving'} onClick={()=>save()}>Save</button>
      :<span className="saved-check" title={'Saved '+draft.updated.slice(0,16)} aria-label="Saved"><Check/></span>}
    {draft.kind!=='sheet'&&<button type="button" title="Edit text and recipient" aria-label="Edit text" onClick={()=>setPanel('edit')}><Pencil/></button>}
    <button type="button" title="Private comments" aria-label="Private comments" className={draft.remarks?'has-remarks':''} onClick={()=>setPanel('comments')}><MessageSquare/></button>
    {draft.id&&<><button type="button" disabled={busy||dirty} title={dirty?'Save changes to view history':'Version history'} aria-label="Version history" onClick={versions}><History/></button>
    <button type="button" disabled={busy||dirty} title={dirty?'Save changes to download':'Download'} aria-label="Download" onClick={()=>setPanel('download')}><Download/></button></>}
  </>;
  return (
    <section className="drafts draft-editor companion-editor">
      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault();
            if (dirty) save();
          }
        }}
      >
        <div className="companion-header"><button type="button" disabled={busy} onClick={goBack} title="Back to all drafts" aria-label="Back to drafts"><ArrowLeft/>Drafts</button>
        <small role="status">{busy?'Working…':notice|| (dirty?'Unsaved changes':<><LockKeyhole/> Private</>)}</small></div>
        {error && (
          <div role="alert">
            {error}
            {copy && (
              <button type="button" disabled={busy} onClick={() => save(true)}>
                Save as copy
              </button>
            )}
          </div>
        )}
        <ReviewPane hidden={hidden} onBack={goBack} toolbar={toolbar} key={workspace} space={space} doc={draft} locked={busy} change={patch=>update({...draft,...patch})}/>
        {draft.body.length > 50000 && (
          <p role="alert">Shorten the draft to 50,000 characters before saving.</p>
        )}
      </form>
      {panel&&<dialog ref={panelRef} className="draft-dialog file-actions" onClose={()=>setPanel(undefined)} aria-label={panel==='download'?'Download':panel==='edit'?'Edit text':'Private comments'}>
        <div className="draft-heading"><h2>{panel==='download'?'Download':panel==='edit'?'Edit text':'Private comments'}</h2>
        <button type="button" aria-label="Close" onClick={()=>panelRef.current?.close()}><X/></button></div>
        {panel==='download'?<><p>{draft.title}</p>{(['pdf',native] as const).map(format=><button className="draft-row" key={format} type="button" onClick={()=>{panelRef.current?.close();exportFile(format)}}><Download/>{fileTypes[format]} <small>.{format}</small></button>)}</>:
         <><fieldset className="draft-fields" disabled={busy}>
         {panel==='edit'&&isDeck?<DraftFields draft={draft} change={patch=>update({...draft,...patch})}/>:panel==='edit'?<><label>Recipient<input maxLength={500} value={draft.recipient} onChange={e=>update({...draft,recipient:e.target.value})}/></label>
          <label>Body<textarea rows={12} maxLength={50000} value={draft.body} onChange={e=>update({...draft,body:e.target.value})}/></label></>:
         <label>Only you can see these. Comments stay out of exports.<textarea rows={7} maxLength={4000} value={draft.remarks} placeholder="Add a comment…" onChange={e=>update({...draft,remarks:e.target.value})}/></label>}
         </fieldset><button type="button" className="primary" onClick={()=>panelRef.current?.close()}>Done</button></>}
      </dialog>}
      {(discard || history) && (
        <dialog
          className="draft-dialog"
          ref={modal}
          aria-label={discard ? 'Discard changes' : 'Version history'}
          onCancel={(e) => {
            if (busy) e.preventDefault();
          }}
          onClose={() => {
            setHistory(undefined);
            setPast(undefined);
            setDiscard(false);
          }}
        >
          {discard ? (
            <>
              <h2>Discard unsaved changes?</h2>
              <p>Any saved versions will stay in Drafts.</p>
              <div className="actions">
                <button onClick={() => modal.current?.close()}>Keep editing</button>
                <button onClick={leave}>Discard changes</button>
              </div>
            </>
          ) : (
            <>
              <div className="draft-heading">
                <h2>Version history</h2>
                <button aria-label="Close history" disabled={busy} onClick={() => modal.current?.close()}>
                  <X />
                </button>
              </div>
              {error && <p role="alert">{error}</p>}
              {past ? (
                <>
                  <div className="actions">
                    <button disabled={busy} onClick={() => setPast(undefined)}>
                      All versions
                    </button>
                    <button
                      className="primary"
                      disabled={busy || past.base === draft.base}
                      onClick={() => save(false, past)}
                    >
                      Restore version
                    </button>
                  </div>
                  <fieldset className="draft-fields" disabled>
                    <DraftFields draft={past} change={() => {}} />
                  </fieldset>
                </>
              ) : (
                history?.map((value,index) => (
                  <button
                    key={value.base}
                    className="draft-row"
                    disabled={busy}
                    onClick={() => load(draft.id, value.base)}
                  >
                    <span>
                      {value.title}
                      <small>
                        {value.updated.slice(0, 16)}
                         · Version {(history?.length||0)-index} {value.base === draft.base ? ' · Current' : ''}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                ))
              )}
            </>
          )}
        </dialog>
      )}
    </section>
  );
}

function DraftFields({ draft, change }: { draft: Draft; change: (patch: Partial<Draft>) => void }) {
  const grid = draft.kind === 'sheet',
    deck = draft.kind === 'slides';
  return (
    <>
      <label>
        Title
        <input
          required
          maxLength={140}
          placeholder={'Untitled ' + types[draft.kind].label.toLowerCase()}
          value={draft.title}
          onChange={(e) => change({ title: e.target.value })}
        />
      </label>
      {!grid && !deck && (
        <label>
          Recipient
          <input
            maxLength={500}
            placeholder="Name or team (optional)"
            value={draft.recipient}
            onChange={(e) => change({ recipient: e.target.value })}
          />
        </label>
      )}
      {grid ? (
        <Grid rows={decode(draft.body, 'sheet')} set={(rows) => change({ body: JSON.stringify(rows) })} />
      ) : deck ? (
        <Slides
          annotate={(index,note)=>change({remarks:[draft.remarks,'[Slide '+(index+1)+'] '+note].filter(Boolean).join('\n')})}
          remaining={4000-draft.remarks.length}
          slides={decode(draft.body, 'slides')}
          set={(slides) => change({ body: JSON.stringify(slides) })}
        />
      ) : (
        <label>
          Body
          <textarea
            rows={10}
            maxLength={50000}
            placeholder="Write your draft…"
            value={draft.body}
            onChange={(e) => change({ body: e.target.value })}
          />
        </label>
      )}
      <label>
        Private remarks
        <textarea
          rows={2}
          maxLength={4000}
          placeholder="Excluded from exports"
          value={draft.remarks}
          onChange={(e) => change({ remarks: e.target.value })}
        />
      </label>
    </>
  );
}

function Grid({ rows, set }: { rows: string[][]; set: (value: string[][]) => void }) {
  const width = Math.max(1, ...rows.map((row) => row.length));
  const letters = Array.from({ length: width }, (_, i) => String.fromCharCode(65 + i));
  return (
    <>
      <div className="draft-grid">
        <table>
          <thead>
            <tr>
              <th />
              {letters.map((letter) => (
                <th key={letter}>{letter}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                {letters.map((letter, j) => (
                  <td key={letter}>
                    <input
                      maxLength={1000}
                      aria-label={letter + (i + 1)}
                      value={row[j] ?? ''}
                      onChange={(e) =>
                        set(
                          rows.map((r, k) =>
                            k !== i ? r : letters.map((_, c) => (c === j ? e.target.value : (r[c] ?? '')))
                          )
                        )
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="actions">
        <button
          type="button"
          disabled={rows.length >= 200}
          onClick={() => set([...rows, Array(width).fill('')])}
        >
          <Plus />
          Add row
        </button>
        <button
          type="button"
          disabled={width >= 26}
          onClick={() => set(rows.map((row) => Array.from({ length: width + 1 }, (_, i) => row[i] ?? '')))}
        >
          <Plus />
          Add column
        </button>
      </div>
    </>
  );
}
function Slides({
  annotate,remaining,slides,
  set,
}: {
  annotate:(index:number,note:string)=>void;remaining:number;slides: { title: string; body: string }[];
  set: (value: { title: string; body: string }[]) => void;
}) {
  const [index,select]=useState(-1),[comment,write]=useState('');
  return (
    <>
      {slides.map((slide, i) => (
        <section className="draft-slide" key={i}>
          <div className="draft-heading">
            <strong>Slide {i + 1}</strong>
            <button type="button" aria-label={'Annotate slide '+(i+1)} title="Annotate slide" onClick={()=>{select(i===index?-1:i);write('')}}><MessageSquarePlus/></button>
            {slides.length > 1 && (
              <button
                type="button"
                aria-label={'Remove slide ' + (i + 1)}
                onClick={() => set(slides.filter((_, k) => k !== i))}
              >
                <X />
              </button>
            )}
          </div>
          {i===index&&<div className="mini-compose">
            <input autoFocus placeholder="Add a comment…" aria-label="Add a comment" value={comment} onChange={e=>write(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();if(e.key==='Escape')select(-1)}}/>
            <button type="button" aria-label="Save comment" disabled={!comment.trim()||comment.length+13>remaining} onClick={()=>{annotate(i,comment.trim());write('');select(-1)}}><Check/></button>
          </div>}
          <input
            aria-label={'Slide ' + (i + 1) + ' title'}
            maxLength={140}
            placeholder="Slide title"
            value={slide.title}
            onChange={(e) => set(slides.map((s, k) => (k === i ? { ...s, title: e.target.value } : s)))}
          />
          <textarea
            rows={4}
            aria-label={'Slide ' + (i + 1) + ' body'}
            maxLength={1800}
            placeholder="Slide content"
            value={slide.body}
            onChange={(e) => set(slides.map((s, k) => (k === i ? { ...s, body: e.target.value } : s)))}
          />
        </section>
      ))}
      <button type="button" disabled={slides.length >= 40} onClick={() => set([...slides, emptySlide()])}>
        <Plus />
        Add slide
      </button>
    </>
  );
}

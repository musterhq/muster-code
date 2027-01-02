/**
 * #1331 Pull requests screen: saved views. A view keeps the search, filters and sort on this computer
 * (`muster.pulls.savedViews.v1`). Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md); built on Muster's
 * Base UI menu and dialog.
 */
import React, {useId, useState} from 'react';
import {Menu} from '@base-ui/react/menu';
import {Dialog} from '@base-ui/react/dialog';
import {Bookmark, Check, ChevronDown, Plus, X} from 'lucide-react';
import {notifyError} from '../../store';
import {device} from '../../../shared/device-noun';
import {PULL_REQUEST_SAVED_VIEWS, type PullRequestListPreferences} from './pullRequestListPreferences';
import {readSavedViewsOf, SAVED_VIEW_NAME_MAX_LENGTH, savedViewNameError, savedViewSelectionOf, writeSavedViewsOf, type SavedView, type SavedViewsKind} from './savedViews';
import '../file-actions.css';

const randomId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

/** `kind` binds the list: the Pull requests screen by default, the Issues screen its own (#1331). */
export function SavedViewsMenu<P = PullRequestListPreferences>({preferences, onApply, kind = PULL_REQUEST_SAVED_VIEWS as unknown as SavedViewsKind<P>}: {preferences: P; onApply: (preferences: P) => void; kind?: SavedViewsKind<P>}) {
  const [views, setViews] = useState<SavedView<P>[]>(() => readSavedViewsOf(kind));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editor, setEditor] = useState<{id?: string; name: string} | null>(null);
  const inputId = useId(), errorId = useId();
  const {view: selectedView, modified} = savedViewSelectionOf(kind, views, selectedId, preferences);
  if ((selectedView?.id ?? null) !== selectedId) setSelectedId(selectedView?.id ?? null);
  const nameError = editor ? savedViewNameError(editor.name, views, editor.id) : null;

  const persist = (next: SavedView<P>[]): boolean => {
    if (!writeSavedViewsOf(kind, next)) { notifyError(new Error(`Could not save ${kind.storageNoun}. Storage on ${device().lower} is unavailable or full.`)); return false; }
    setViews(next);
    return true;
  };
  const saveName = () => {
    if (!editor || nameError) return;
    const name = editor.name.trim();
    if (editor.id) {
      if (!views.some(view => view.id === editor.id)) { setEditor({name: editor.name}); notifyError(new Error('This saved view was removed. Your name has been kept: save it as a new view or cancel.')); return; }
      if (persist(views.map(view => view.id === editor.id ? {...view, name} : view))) setEditor(null);
      return;
    }
    const id = randomId();
    if (persist([...views, {id, name, preferences: kind.normalize(preferences)}])) { setSelectedId(id); setEditor(null); }
  };

  return <>
    <Menu.Root>
      <Menu.Trigger className="pulls-tool" aria-label={kind.menuLabel} title={selectedView?.name ?? kind.menuLabel}>
        <Bookmark size={15} aria-hidden="true"/>
        <span className="pulls-tool-name" dir={selectedView ? 'auto' : undefined}>{selectedView?.name ?? 'Views'}</span>
        {modified ? <span aria-label="Modified view">*</span> : null}
        <ChevronDown size={12} aria-hidden="true"/>
      </Menu.Trigger>
      <Menu.Portal><Menu.Positioner side="bottom" align="start" sideOffset={4} className="ui-menu-positioner">
        <Menu.Popup className="ui-menu pulls-menu">
          {views.map(view => <Menu.Item key={view.id} onClick={() => { setSelectedId(view.id); onApply(kind.normalize(view.preferences)); }}>
            {selectedView?.id === view.id && !modified ? <Check size={14} aria-hidden="true"/> : <Bookmark size={14} aria-hidden="true"/>}
            <span className="pulls-menu-text" dir="auto">{view.name}</span>
          </Menu.Item>)}
          {views.length > 0 ? <Menu.Separator/> : null}
          <Menu.Item onClick={() => setEditor({name: kind.suggestedName(preferences)})}><Plus size={14} aria-hidden="true"/><span>Save current view…</span></Menu.Item>
          {selectedView ? <>
            {modified ? <Menu.Item onClick={() => persist(views.map(view => view.id === selectedView.id ? {...view, preferences: kind.normalize(preferences)} : view))}><span>Update saved view</span></Menu.Item> : null}
            <Menu.Item onClick={() => setEditor({id: selectedView.id, name: selectedView.name})}><span>Rename view…</span></Menu.Item>
            <Menu.Item className="is-danger" onClick={() => { if (persist(views.filter(view => view.id !== selectedView.id))) setSelectedId(null); }}><span>Delete view</span></Menu.Item>
          </> : null}
        </Menu.Popup>
      </Menu.Positioner></Menu.Portal>
    </Menu.Root>
    <Dialog.Root open={editor !== null} onOpenChange={open => { if (!open) setEditor(null); }}>
      <Dialog.Portal><Dialog.Backdrop className="file-dialog-backdrop"/>
        <Dialog.Popup className="file-dialog pulls-view-dialog">
          <div className="file-dialog-heading"><Dialog.Title>{editor?.id ? `Rename ${kind.dialogNoun}` : `Save ${kind.dialogNoun}`}</Dialog.Title><Dialog.Close className="icon-button" aria-label="Close"><X size={16}/></Dialog.Close></div>
          <Dialog.Description>Save your search, filters, and sort order on {device().lower}.</Dialog.Description>
          <form onSubmit={event => { event.preventDefault(); saveName(); }}>
            <label htmlFor={inputId}>View name</label>
            <input id={inputId} autoFocus value={editor?.name ?? ''} maxLength={SAVED_VIEW_NAME_MAX_LENGTH} placeholder={kind.placeholder}
              aria-invalid={Boolean(editor?.name && nameError)} aria-describedby={nameError && editor?.name ? errorId : undefined}
              onChange={event => { const name = event.target.value; setEditor(current => current ? {...current, name} : null); }}/>
            {nameError && editor?.name ? <p id={errorId} className="file-action-error" role="alert">{nameError}</p> : null}
            <footer>
              <Dialog.Close>Cancel</Dialog.Close>
              <button type="submit" className="file-action-primary" disabled={nameError !== null}>Save</button>
            </footer>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}

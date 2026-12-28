import React, {useEffect, useId, useMemo, useRef, useState} from 'react';
import {Dialog} from '@base-ui/react/dialog';
import {Bot, Box, CircleDot, Command, FileSearch, FileText, FolderOpen, Layers, MessageCircle, MessageSquare, Scale, Search, SquarePen, type LucideIcon} from 'lucide-react';
import {workLabel} from './preferences';
import {parsePaletteQuery} from '../renderer/commandPalette';
import {parseSearch, SEARCH_SCOPES, SEARCH_SCOPE_LABEL, type SearchScope} from '../shared/search-query';
import type {Result} from '../main/enterprise/session';
import {imeComposing} from '../renderer/ime';
import {isChord} from '../renderer/focus';
import {fuzzyMatch, MAX_CHAT_RESULTS, moveHighlight, splitHighlight, type FuzzyMatch} from '../renderer/spotlightModel';
import '../renderer/components/spotlight-search.css';
import './WorkSearch.css';

type ItemScope = Exclude<SearchScope, 'all'>;
type Item = {id: string; title: string; scope: ItemScope; location?: string; open: () => void};
type Action = {id: string; title: string; shortcut: string; run: () => void};
const icons: Record<ItemScope, LucideIcon> = {
  tasks: CircleDot, agents: Bot, projects: Layers, documents: FileText, comments: MessageSquare, outputs: Box, decisions: Scale,
};
const actionIcon = (id: string) => id === 'new-chat' ? SquarePen : id === 'open-folder' ? FolderOpen
  : id === 'search-files' ? FileSearch : Command;
type Row = {
  key: string; title: string; icon: LucideIcon; location?: string; shortcut?: string;
  ranges: FuzzyMatch['ranges']; snippet?: Excerpt; open: () => void;
};
type Props = {
  labels?: Record<string,string>;
  items?: readonly Item[];
  actions?: readonly Action[];
  history: Result['rows'];
  workspace: string;
  unavailable?: boolean;
  onClose: () => void;
  onSelect: (id: string) => void;
  loadMessages: (id: string) => Promise<Result['rows']>;
};

type Excerpt = {text: string; ranges: FuzzyMatch['ranges']};
const mac = /mac/i.test(navigator.platform || navigator.userAgent);

function excerpt(messages: string[], query: string): Excerpt | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const body = messages[i];
    if (!body) continue;
    const at = body.toLocaleLowerCase().indexOf(query);
    if (at < 0) continue;
    const start = Math.max(0, at - 32);
    const end = Math.min(body.length, at + query.length + 72);
    const prefix = start ? '…' : '';
    const offset = at - start + prefix.length;
    const text = prefix + body.slice(start, end).replace(/\s/g, ' ') + (end < body.length ? '…' : '');
    return {text, ranges: [[offset, offset + query.length]]};
  }
}

function Highlight({text, ranges}: Excerpt) {
  return <>{splitHighlight(text, ranges).map((part, i) =>
    part.highlighted ? <mark key={i}>{part.text}</mark> : <React.Fragment key={i}>{part.text}</React.Fragment>)}</>;
}

export function WorkSearch({history, workspace, unavailable, onClose, onSelect, loadMessages, items = [], actions = [], labels}: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [composing, setComposing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [launcher] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const activating = useRef(false);
  const listId = useId();
  const [tab, setTab] = useState<SearchScope>('all');
  const {mode, text} = parsePaletteQuery(query);
  const commands = mode === 'commands';
  const parsed = parseSearch(text);
  const selected = parsed.scope === 'all' ? tab : parsed.scope;
  const chatsVisible = !commands && selected === 'all';
  const term = (commands ? text : parsed.text).toLocaleLowerCase();
  const scopeBar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scopeBar.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }, [selected, commands]);
  const label = commands ? workLabel(labels, 'commands', 'Command palette') : workLabel(labels, 'search', 'Search chats');
  const scopeTitle = (kind: SearchScope) => {
    const key = kind === 'projects' ? 'projects' : kind === 'documents' ? 'files' : kind === 'agents' ? 'agent' : '';
    return key ? workLabel(labels, key, SEARCH_SCOPE_LABEL[kind]) : SEARCH_SCOPE_LABEL[kind];
  };
  function changeScope(next: SearchScope) {
    setTab(next);
    setQuery(parsed.text);
    setActive(0);
    input.current?.focus();
  }

  // The list is the authority for IDs. Requests are shared only for the lifetime of
  // this exact history snapshot, never across an account, workspace or reopen.
  const scope = useMemo(() => {
    const chats = new Map<string, string>();
    if (!unavailable) for (const row of history) {
      if (row.id && !chats.has(row.id)) chats.set(row.id, row.title || 'Untitled chat');
    }
    return {chats, recent: [...chats.keys()].slice(0, MAX_CHAT_RESULTS),
      reads: new Map<string, Promise<string[] | null>>()};
  }, [history, workspace, unavailable]);
  const [result, setResult] = useState<{
    scope: typeof scope; term: string; hits: Map<string, Excerpt>; failed: number;
  }>();
  const loader = useRef(loadMessages);
  loader.current = loadMessages;
  const searchMessages = chatsVisible && !parsed.identifier && term.length >= 2 && !composing && scope.recent.length > 0;
  useEffect(() => {
    if (!searchMessages) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      let next = 0, failed = 0;
      const hits = new Map<string, Excerpt>();
      async function read() {
        while (live && next < scope.recent.length) {
          const id = scope.recent[next++];
          let pending = scope.reads.get(id);
          if (!pending) {
            pending = loader.current(id).then(rows => rows.map(row => row.body)).catch(() => null);
            scope.reads.set(id, pending);
          }
          const messages = await pending;
          if (!live) return;
          if (!messages) { failed++; continue; }
          const hit = excerpt(messages, term);
          if (hit) hits.set(id, hit);
        }
      }
      await Promise.all([read(), read()]);
      if (live) setResult({scope, term, hits, failed});
    }, 240);
    return () => { live = false; window.clearTimeout(timer); };
  }, [scope, term, searchMessages]);

  const current = searchMessages && result?.scope === scope && result.term === term ? result : undefined;
  const pending = searchMessages && !current;
  const chats = useMemo(() => {
    if (!chatsVisible) return [];
    const matches = [];
    for (const [id, title] of scope.chats) {
      const match = fuzzyMatch(term, title);
      const snippet = current?.hits.get(id);
      if (match || snippet) matches.push({id, title, match, snippet});
    }
    // Stable sort retains the server's recent order for equally ranked rows.
    if (term) matches.sort((a, b) => (b.match?.score ?? -Infinity) - (a.match?.score ?? -Infinity));
    return term ? matches : matches.slice(0, MAX_CHAT_RESULTS);
  }, [scope, term, current, chatsVisible]);

  const rows: Row[] = [];
  const sections: {name: string; start: number; entries: Row[]}[] = [];
  function group(name: string, entries: Row[]) {
    if (!entries.length) return;
    sections.push({name, start: rows.length, entries});
    rows.push(...entries);
  }
  const exact = !commands && parsed.identifier && (selected === 'all' || selected === 'tasks')
    ? items.find(item => item.scope === 'tasks' && item.id.toUpperCase() === parsed.identifier?.key) : undefined;
  function itemRow(item: Item, ranges: FuzzyMatch['ranges']): Row {
    return {key: item.scope + ':' + item.id, title: item.title, icon: icons[item.scope], ranges,
      location: item.location ?? SEARCH_SCOPE_LABEL[item.scope].slice(0,-1), open: item.open};
  }
  if (exact) group('Tasks', [itemRow(exact, [])]);
  const chatRows = chats.map(({id, title, match, snippet}, i): Row => ({
    key: 'chat:' + id, title, icon: MessageCircle, ranges: match?.ranges ?? [], snippet, location: workspace,
    shortcut: i < MAX_CHAT_RESULTS ? (mac ? '⌘' : 'Ctrl+') + (i + 1) : undefined,
    open: () => onSelect(id),
  }));
  group(workLabel(labels, 'chats', 'Chats'), chatRows);
  if (!commands && (term || selected !== 'all')) {
    for (const kind of SEARCH_SCOPES) {
      if (kind === 'all' || (selected !== 'all' && selected !== kind)) continue;
      const matches = [];
      for (const item of items) {
        if (item.scope !== kind || item === exact) continue;
        const title = fuzzyMatch(term, item.title);
        const match = title ?? fuzzyMatch(term, item.location ?? '') ?? fuzzyMatch(term, item.id);
        if (match) matches.push({item, score: match.score, ranges: title?.ranges ?? []});
      }
      matches.sort((a,b) => b.score - a.score);
      group(scopeTitle(kind), matches.map(({item,ranges}) => itemRow(item,ranges)));
    }
  }
  if (commands || selected === 'all') {
    group(workLabel(labels, 'commands', commands ? 'Commands' : 'Quick actions'), actions.flatMap(action => {
      const key = action.id === 'new-chat' ? 'new_chat' : action.id === 'search-files' ? 'files' : action.id;
      const title = workLabel(labels, key, action.title);
      const original = action.id === 'new-chat' ? 'New chat' : action.title;
      const match = fuzzyMatch(term, title);
      return match || fuzzyMatch(term, original) ? [{key:'action:' + action.id, title, icon: commands ? Command : actionIcon(action.id),
        ranges: match?.ranges ?? [], shortcut: action.shortcut, open: action.run}] : [];
    }));
  }
  const index = Math.min(active, rows.length - 1);
  const optionId = index >= 0 ? listId + '-' + index : undefined;
  useEffect(() => {
    if (optionId) document.getElementById(optionId)?.scrollIntoView({block: 'nearest'});
  }, [optionId]);
  function choose(row: Row | undefined) {
    if (!row) return;
    activating.current = true;
    onClose();
    row.open();
  }
  const status = !chatsVisible ? '' : unavailable ? 'Chat history is unavailable. Reconnect and try again.'
    : pending ? 'Searching recent messages…'
    : current?.failed ? 'Some recent messages are unavailable. Results may be incomplete.'
    : current && scope.chats.size > scope.recent.length ? 'Message matches cover the ' + MAX_CHAT_RESULTS + ' most recent chats.'
    : current ? 'Searched chat titles and recent messages.' : '';
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="work-search spotlight-backdrop"/>
      <Dialog.Popup className="work-search spotlight-panel" initialFocus={input}
        finalFocus={() => activating.current ? false : launcher} aria-label={label}>
        <label className="spotlight-search-field">
          {commands ? <Command size={16} aria-hidden/> : <Search size={16} aria-hidden/>}
          <input ref={input} autoFocus role="combobox" aria-label={label} aria-expanded aria-controls={listId}
            aria-activedescendant={optionId} autoComplete="off" spellCheck={false} maxLength={256}
            placeholder={commands ? workLabel(labels, 'commands', 'Run a command') : workLabel(labels, 'search', 'Search chats, tasks, agents, files — OSS-12 jumps to a task, > for commands')} value={query} onChange={e => {setQuery(e.target.value); setActive(0);}}
            onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
            onKeyDown={event => {
              if (composing || imeComposing(event)) { event.stopPropagation(); return; }
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                setActive(moveHighlight(rows.length, index, event.key === 'ArrowDown' ? 1 : -1));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                choose(rows[index]);
              } else if (event.key === 'Escape') {
                event.preventDefault(); event.stopPropagation(); onClose();
              } else if (/^[1-9]$/.test(event.key) && isChord(event.nativeEvent, event.key)) {
                event.preventDefault(); event.stopPropagation(); choose(chatRows[Number(event.key) - 1]);
              } else if (isChord(event.nativeEvent, event.key.toLowerCase())) {
                const shortcut = event.key.toUpperCase();
                const action = actions.find(item => item.shortcut === '⌘' + shortcut || item.shortcut === 'Ctrl+' + shortcut);
                if (action) {
                  event.preventDefault(); event.stopPropagation();
                  activating.current = true;
                  onClose();
                  action.run();
                }
              }
            }}/>
        </label>
        {!commands && <div ref={scopeBar} className="spotlight-scopes" role="tablist" aria-label="Search in">
          {SEARCH_SCOPES.map((kind, i) => <button key={kind} type="button" role="tab" className="spotlight-scope"
            aria-selected={kind === selected} tabIndex={kind === selected ? 0 : -1}
            onClick={() => changeScope(kind)}
            onKeyDown={event => {
              const count = SEARCH_SCOPES.length;
              const next = event.key === 'ArrowRight' ? (i+1)%count : event.key === 'ArrowLeft' ? (i+count-1)%count
                : event.key === 'Home' ? 0 : event.key === 'End' ? count-1 : -1;
              if (next < 0) return;
              event.preventDefault();
              changeScope(SEARCH_SCOPES[next]);
              event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus();
            }}>{scopeTitle(kind)}</button>)}
        </div>}
        <div className="spotlight-results" id={listId} role="listbox" aria-label={commands ? workLabel(labels, 'commands', 'Commands') : 'Search results'} aria-busy={pending}>
          {sections.map(({name, start, entries}) => <div key={name + start} className="spotlight-section">
            <div className="spotlight-section-label">{name}</div>
            {entries.map((row, offset) => {
              const i = start + offset;
              return <button key={row.key} type="button" role="option" id={listId + '-' + i} tabIndex={-1}
                className="spotlight-row" aria-selected={index === i} data-active={index === i ? '' : undefined}
                onMouseEnter={() => setActive(i)} onClick={() => choose(row)}>
                <span className="spotlight-row-icon"><row.icon size={14} aria-hidden/></span>
                <span className="spotlight-row-text">
                  <span className="spotlight-row-title"><Highlight text={row.title} ranges={row.ranges}/></span>
                  {row.snippet && <span className="spotlight-row-snippet"><Highlight {...row.snippet}/></span>}
                </span>
                {row.location && <span className="spotlight-row-location">{row.location}</span>}
                {row.shortcut && <kbd className="spotlight-shortcut">{row.shortcut}</kbd>}
              </button>;
            })}
          </div>)}
          {!rows.length && !pending && <div className="spotlight-empty">{commands ? 'No matching commands'
            : selected !== 'all' ? 'No matching ' + scopeTitle(selected).toLowerCase() : term ? 'No matches' : 'No recent chats'}</div>}
        </div>
        <div className="spotlight-status" role="status">{status}</div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

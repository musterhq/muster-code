/**
 * #1331 Pull requests screen: the search field, the Sort and Filters menus and the host menu. Ported from an
 * MIT-licensed upstream (see THIRD_PARTY_NOTICES.md); built on Muster's Base UI menus and its IPC for the host's labels
 * and authors.
 */
import React, {useEffect, useState, type ElementType, type ReactNode} from 'react';
import {Menu} from '@base-ui/react/menu';
import {
  Bell, CalendarArrowDown, CalendarArrowUp, Check, ChevronRight, CircleCheck, CircleDashed, CircleSlash, CircleX, Clock, Eye, EyeOff, FolderGit2,
  GitMerge, GitPullRequestArrow, GitPullRequestClosed, GitPullRequestDraft, Layers, ListChecks, ListFilter, Loader2, Maximize2, Minimize2, PenLine,
  Plug2, Search, Tag, UserLock, UserRound, ArrowDownUp,
} from 'lucide-react';
import type {PullRequestActor, PullRequestInvolvement, PullRequestLabel, PullRequestListFilters, PullRequestListState} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';
import {PullRequestActorAvatar} from './pullRequestPresentation';
import {
  pullRequestAuthorChoices, pullRequestLabelChoices, pullRequestLabelColor, selectedPullRequestLabels,
  type PullRequestAuthorFacet, type PullRequestLabelFacet, type PullRequestListSort,
} from './pullRequestList.logic';

export interface PullRequestFilterOption<Value extends string> {readonly value: Value; readonly label: string; readonly Icon: ElementType<{size?: number; 'aria-hidden'?: boolean | 'true'}>; readonly unavailable?: string | undefined}

export const INVOLVEMENT_TABS: ReadonlyArray<PullRequestFilterOption<PullRequestInvolvement>> = [
  {value: 'all', label: 'All', Icon: Layers},
  {value: 'reviewing', label: 'Reviewing', Icon: Eye},
  {value: 'authored', label: 'Authored', Icon: PenLine},
  {value: 'watching', label: 'Watching', Icon: Bell},
];
export const STATE_TABS: ReadonlyArray<PullRequestFilterOption<PullRequestListState>> = [
  {value: 'all', label: 'All', Icon: Layers},
  {value: 'open', label: 'Open', Icon: GitPullRequestArrow},
  {value: 'closed', label: 'Closed', Icon: GitPullRequestClosed},
  {value: 'merged', label: 'Merged', Icon: GitMerge},
];
export const SORT_OPTIONS: ReadonlyArray<PullRequestFilterOption<PullRequestListSort>> = [
  {value: 'ready', label: 'Merge readiness', Icon: ListChecks},
  {value: 'blocked', label: 'Blocked on me', Icon: UserLock},
  {value: 'updated', label: 'Recently updated', Icon: Clock},
  {value: 'newest', label: 'Newest shown', Icon: CalendarArrowDown},
  {value: 'oldest', label: 'Oldest shown', Icon: CalendarArrowUp},
  {value: 'largest', label: 'Largest shown', Icon: Maximize2},
  {value: 'smallest', label: 'Smallest shown', Icon: Minimize2},
];
const UNFILTERED = 'all';
const DRAFT_OPTIONS: ReadonlyArray<PullRequestFilterOption<string>> = [
  {value: UNFILTERED, label: 'All', Icon: Layers}, {value: 'only', label: 'Drafts only', Icon: GitPullRequestDraft}, {value: 'hide', label: 'Hide drafts', Icon: EyeOff},
];
const REVIEW_OPTIONS: ReadonlyArray<PullRequestFilterOption<string>> = [
  {value: UNFILTERED, label: 'All', Icon: Layers}, {value: 'approved', label: 'Approved', Icon: CircleCheck}, {value: 'changes-requested', label: 'Changes requested', Icon: CircleX},
  {value: 'review-required', label: 'Review required', Icon: CircleDashed}, {value: 'none', label: 'No reviews', Icon: CircleSlash},
];
const CHECKS_OPTIONS: ReadonlyArray<PullRequestFilterOption<string>> = [
  {value: UNFILTERED, label: 'All', Icon: Layers}, {value: 'passing', label: 'Passing', Icon: CircleCheck}, {value: 'failing', label: 'Failing', Icon: CircleX},
];

// ---------------------------------------------------------------------------
// Menu plumbing

export function MenuShell({trigger, label, children, align = 'end', className = ''}: {trigger: ReactNode; label: string; children: ReactNode; align?: 'start' | 'end'; className?: string}) {
  return <Menu.Root>
    <Menu.Trigger className="pulls-tool" aria-label={label}>{trigger}</Menu.Trigger>
    <Menu.Portal><Menu.Positioner side="bottom" align={align} sideOffset={4} className="ui-menu-positioner">
      <Menu.Popup className={`ui-menu pulls-menu ${className}`.trim()}>{children}</Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>;
}
export function Submenu({trigger, children}: {trigger: ReactNode; children: ReactNode}) {
  return <Menu.SubmenuRoot>
    <Menu.SubmenuTrigger className="pulls-menu-sub">{trigger}<ChevronRight size={13} aria-hidden="true" className="pulls-menu-chevron"/></Menu.SubmenuTrigger>
    <Menu.Portal><Menu.Positioner side="right" align="start" sideOffset={2} className="ui-menu-positioner">
      <Menu.Popup className="ui-menu pulls-menu">{children}</Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.SubmenuRoot>;
}
export function RadioGroup<Value extends string>({label, value, options, onChange}: {label: string; value: Value; options: ReadonlyArray<PullRequestFilterOption<Value>>; onChange: (value: Value) => void}) {
  return <Menu.RadioGroup value={value} onValueChange={next => { if (next !== value) onChange(next as Value); }}>
    <Menu.Group><Menu.GroupLabel className="ui-menu-label">{label}</Menu.GroupLabel>
      {options.map(option => <Menu.RadioItem key={option.value} value={option.value} disabled={option.unavailable !== undefined} title={option.unavailable}>
        <option.Icon size={14} aria-hidden="true"/><span className="pulls-menu-text">{option.label}</span>
        {option.unavailable ? <span className="pulls-menu-aside">· Unavailable</span> : null}
        <Menu.RadioItemIndicator className="pulls-menu-check"><Check size={13}/></Menu.RadioItemIndicator>
      </Menu.RadioItem>)}
    </Menu.Group>
  </Menu.RadioGroup>;
}
export function PullRequestFilterRadioSubmenu<Value extends string>({label, value, options, onChange}: {label: string; value: Value; options: ReadonlyArray<PullRequestFilterOption<Value>>; onChange: (value: Value) => void}) {
  const current = options.find(option => option.value === value) ?? options[0];
  if (!current) return null;
  return <Submenu trigger={<><current.Icon size={14} aria-hidden="true"/><span className="pulls-menu-text">{label}</span><span className="pulls-menu-aside">{current.label}</span></>}>
    <RadioGroup label={label} value={value} options={options} onChange={onChange}/>
  </Submenu>;
}

// ---------------------------------------------------------------------------
// Search

export function PullRequestSearchInput({value, busy, label, placeholder, inputRef, onChange, onSubmit}: {
  value: string; busy?: boolean; label: string; placeholder: string; inputRef?: React.Ref<HTMLInputElement>;
  onChange: (value: string) => void; onSubmit: (value: string) => void;
}) {
  return <label className="pulls-search">
    {busy ? <Loader2 size={14} aria-hidden="true" className="is-spinning"/> : <Search size={14} aria-hidden="true"/>}
    <input ref={inputRef} type="text" role="searchbox" value={value} placeholder={placeholder} aria-label={label} spellCheck={false} autoComplete="off"
      onChange={event => {
        onChange(event.currentTarget.value);
        if ((event.nativeEvent as InputEvent).inputType === 'insertFromPaste') onSubmit(event.currentTarget.value);
      }}
      onKeyDown={event => {
        const composing = event.nativeEvent.isComposing || event.keyCode === 229;
        if (event.key === 'Enter' && !composing) onSubmit(event.currentTarget.value);
        if (event.key !== 'Escape' || event.defaultPrevented || composing) return;
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.currentTarget.value) return;
        event.stopPropagation();
        onChange(''); onSubmit('');
      }}/>
  </label>;
}

export function PullRequestSortMenu({value, onChange}: {value: PullRequestListSort; onChange: (sort: PullRequestListSort) => void}) {
  return <ListSortMenu value={value} options={SORT_OPTIONS} onChange={onChange}/>;
}

/** The Sort button and its choices; the Issues screen (#1331) gives its own. */
export function ListSortMenu<Value extends string>({value, options, onChange, label = 'Sort'}: {value: Value; options: ReadonlyArray<PullRequestFilterOption<Value>>; onChange: (sort: Value) => void; label?: string}) {
  return <MenuShell label={label} align="start" trigger={<><ArrowDownUp size={15} aria-hidden="true"/><span>Sort</span></>}>
    <Menu.RadioGroup value={value} onValueChange={next => onChange(next as Value)}>
      {options.map(option => <Menu.RadioItem key={option.value} value={option.value}>
        <option.Icon size={14} aria-hidden="true"/><span className="pulls-menu-text">{option.label}</span>
        <Menu.RadioItemIndicator className="pulls-menu-check"><Check size={13}/></Menu.RadioItemIndicator>
      </Menu.RadioItem>)}
    </Menu.RadioGroup>
  </MenuShell>;
}

// ---------------------------------------------------------------------------
// Author and label pickers, searched on the host as you type

const OPTION_SEARCH_DEBOUNCE_MS = 250;
function useDebounced<T>(value: T, ms: number): T {
  const [held, setHeld] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setHeld(value), ms); return () => clearTimeout(timer); }, [value, ms]);
  return held;
}
export function useHostedOptions<T>(folderIds: readonly string[], kind: 'labels' | 'authors', query: string): {items: T[]; error: string | null; pending: boolean} {
  const typed = query.trim().slice(0, 100);
  const sent = useDebounced(typed, OPTION_SEARCH_DEBOUNCE_MS);
  const [answer, setAnswer] = useState<{key: string; items: T[]; error: string | null}>();
  const key = `${kind}\n${sent}\n${folderIds.join(',')}`;
  useEffect(() => {
    let live = true;
    const read = kind === 'labels' ? invoke('github.repo.labels', {folderIds: [...folderIds]}).then(out => ({items: out.labels as T[], error: out.error ?? null}))
      : invoke('github.repo.authors', {folderIds: [...folderIds], ...(sent ? {query: sent} : {})}).then(out => ({items: out.authors as T[], error: out.error ?? null}));
    read.then(out => { if (live) setAnswer({key, ...out}); }, cause => { if (live) setAnswer({key, items: [], error: String(cause)}); });
    return () => { live = false; };
  }, [key]);
  // Until the search catches up with the typing, the host's answers are for older text.
  return sent === typed && answer?.key === key ? {items: answer.items, error: answer.error, pending: false} : {items: [], error: null, pending: true};
}

export function AuthorChoices({value, options, folderIds, onChange, searchLabel = 'Search authors', emptyLabel = 'No authors found', errorLabel = 'Couldn’t search authors on the host'}: {
  value: string | undefined; options: ReadonlyArray<PullRequestAuthorFacet>; folderIds: readonly string[]; onChange: (author: string | undefined) => void;
  /** The Issues screen's Assignee picker (#1331) says people. */
  searchLabel?: string; emptyLabel?: string; errorLabel?: string;
}) {
  const [query, setQuery] = useState('');
  const hosted = useHostedOptions<PullRequestActor>(folderIds, 'authors', query);
  const login = value?.toLowerCase() ?? '';
  const visible = [
    ...(value ? [options.find(option => option.actor.login.toLowerCase() === login) ?? {actor: {login: value, avatarUrl: null}, count: 0, mergedCount: 0}] : []),
    ...pullRequestAuthorChoices(options, hosted.items, query).filter(option => option.actor.login.toLowerCase() !== login),
  ].slice(0, 30);
  return <>
    <Menu.Input className="pulls-menu-search" autoFocus value={query} onChange={event => setQuery(event.currentTarget.value)} placeholder={searchLabel} aria-label={searchLabel}/>
    <Menu.List>
      <Menu.RadioGroup value={value ?? ''} onValueChange={next => { if (String(next).toLowerCase() !== login) onChange(String(next) || undefined); }}>
        <Menu.RadioItem value=""><Layers size={14} aria-hidden="true"/><span className="pulls-menu-text">Anyone</span><Menu.RadioItemIndicator className="pulls-menu-check"><Check size={13}/></Menu.RadioItemIndicator></Menu.RadioItem>
        {visible.map(option => <Menu.RadioItem key={option.actor.login.toLowerCase()} value={option.actor.login}>
          <PullRequestActorAvatar actor={option.actor}/><span className="pulls-menu-text">{option.actor.login}</span>
          {option.mergedCount > 0 ? <span className="pulls-menu-aside">{option.mergedCount === 1 ? '1 merge loaded' : `${option.mergedCount} merges loaded`}</span> : null}
          <Menu.RadioItemIndicator className="pulls-menu-check"><Check size={13}/></Menu.RadioItemIndicator>
        </Menu.RadioItem>)}
        {visible.length === 0 && !hosted.pending ? <Menu.Item disabled>{hosted.error === null ? emptyLabel : errorLabel}</Menu.Item> : null}
      </Menu.RadioGroup>
    </Menu.List>
  </>;
}

export function LabelChoices({value, options, folderIds, onChange}: {value: ReadonlyArray<string>; options: ReadonlyArray<PullRequestLabelFacet>; folderIds: readonly string[]; onChange: (labels: ReadonlyArray<string>) => void}) {
  const [query, setQuery] = useState('');
  const hosted = useHostedOptions<PullRequestLabel>(folderIds, 'labels', '');
  const selected = new Set(value.map(name => name.toLowerCase()));
  const choices = pullRequestLabelChoices(options, hosted.items, query);
  const visible = [...selectedPullRequestLabels(options, hosted.items, value).filter(label => !choices.some(option => option.name.toLowerCase() === label.name.toLowerCase())), ...choices];
  return <>
    <Menu.Input className="pulls-menu-search" autoFocus value={query} onChange={event => setQuery(event.currentTarget.value)} placeholder="Search labels" aria-label="Search labels"/>
    <Menu.List>
      {visible.length === 0 && !hosted.pending ? <Menu.Item disabled>{hosted.error === null ? 'No labels found' : 'Couldn’t search labels on the host'}</Menu.Item> : null}
      {visible.map(option => {
        const key = option.name.toLowerCase();
        const dot = pullRequestLabelColor(option.color);
        return <Menu.CheckboxItem key={key} checked={selected.has(key)} closeOnClick={false}
          onCheckedChange={next => onChange(next ? [...value, option.name] : value.filter(name => name.toLowerCase() !== key))}>
          <span aria-hidden="true" className="pulls-label-dot" {...(dot ? {style: {'--label': dot} as React.CSSProperties} : {})}/>
          <span className="pulls-menu-text" dir="auto">{option.name}</span>
          {option.count > 0 ? <span className="pulls-menu-aside">{option.count}</span> : null}
          <Menu.CheckboxItemIndicator className="pulls-menu-check"><Check size={13}/></Menu.CheckboxItemIndicator>
        </Menu.CheckboxItem>;
      })}
    </Menu.List>
  </>;
}

// ---------------------------------------------------------------------------
// Filters

export interface PullRequestFolderOption {readonly id: string; readonly name: string}

export function PullRequestFiltersMenu({state, onState, involvement, onInvolvement, filters, onFilters, authorOptions, labelOptions, folderIds, folders, folderId, onFolder}: {
  state: PullRequestListState;
  onState: (state: PullRequestListState) => void;
  involvement: PullRequestInvolvement;
  onInvolvement: (involvement: PullRequestInvolvement) => void;
  filters: PullRequestListFilters;
  onFilters: (filters: PullRequestListFilters) => void;
  authorOptions: ReadonlyArray<PullRequestAuthorFacet>;
  labelOptions: ReadonlyArray<PullRequestLabelFacet>;
  /** The folders the pickers ask the host about. */
  folderIds: readonly string[];
  folders: ReadonlyArray<PullRequestFolderOption>;
  folderId: string | undefined;
  onFolder: (folderId: string | undefined) => void;
}) {
  const selectedLabels = filters.labels ?? [];
  const filterCount = [state !== 'open', involvement !== 'all', folderId, filters.draft, filters.review, filters.checks, filters.author, ...selectedLabels].filter(Boolean).length;
  const update = (next: Partial<PullRequestListFilters>) => onFilters(Object.fromEntries(Object.entries({...filters, ...next}).filter(([, value]) => value !== undefined)) as PullRequestListFilters);
  const updateOne = (key: 'draft' | 'review' | 'checks', value: string) => update({[key]: value === UNFILTERED ? undefined : value} as Partial<PullRequestListFilters>);
  const folderOptions: ReadonlyArray<PullRequestFilterOption<string>> = [{value: UNFILTERED, label: 'All folders', Icon: Layers}, ...folders.map(folder => ({value: folder.id, label: folder.name, Icon: FolderGit2}))];
  return <MenuShell label="Filters" trigger={<><ListFilter size={15} aria-hidden="true"/><span>Filters</span>{filterCount > 0 ? <span className="pulls-count-pill">{filterCount}</span> : null}</>}>
    <PullRequestFilterRadioSubmenu label="State" value={state} options={STATE_TABS} onChange={onState}/>
    <PullRequestFilterRadioSubmenu label="Involvement" value={involvement} options={INVOLVEMENT_TABS} onChange={onInvolvement}/>
    <Menu.Separator/>
    <Menu.FilterProvider filter={null}>
      <Submenu trigger={<><UserRound size={14} aria-hidden="true"/><span className="pulls-menu-text">Author</span><span className="pulls-menu-aside">{filters.author ?? 'Anyone'}</span></>}>
        <AuthorChoices value={filters.author} options={authorOptions} folderIds={folderIds} onChange={author => update({author})}/>
      </Submenu>
    </Menu.FilterProvider>
    <Menu.FilterProvider filter={null}>
      <Submenu trigger={<><Tag size={14} aria-hidden="true"/><span className="pulls-menu-text">Labels</span><span className="pulls-menu-aside">{selectedLabels.length === 0 ? 'Any' : `${selectedLabels.length} selected`}</span></>}>
        <LabelChoices value={selectedLabels} options={labelOptions} folderIds={folderIds} onChange={labels => update({labels: labels.length === 0 ? undefined : labels.slice(0, 10)})}/>
      </Submenu>
    </Menu.FilterProvider>
    <PullRequestFilterRadioSubmenu label="Draft" value={filters.draft ?? UNFILTERED} options={DRAFT_OPTIONS} onChange={draft => updateOne('draft', draft)}/>
    <PullRequestFilterRadioSubmenu label="Review" value={filters.review ?? UNFILTERED} options={REVIEW_OPTIONS} onChange={review => updateOne('review', review)}/>
    <PullRequestFilterRadioSubmenu label="Checks" value={filters.checks ?? UNFILTERED} options={CHECKS_OPTIONS} onChange={checks => updateOne('checks', checks)}/>
    <Menu.Separator/>
    <PullRequestFilterRadioSubmenu label="Folder" value={folderId ?? UNFILTERED} options={folderOptions} onChange={next => onFolder(next === UNFILTERED ? undefined : next)}/>
  </MenuShell>;
}

/** The host menu: every host, or one. Shown as an icon only while a host is picked, like the upstream provider menu. */
export function PullRequestHostMenu({host, hosts, onHost}: {host: string | undefined; hosts: readonly string[]; onHost: (host: string | undefined) => void}) {
  return <ListOptionMenu label="Filter by host" groupLabel="Host" value={host ?? ''} triggerLabel={host ?? 'All'} onChange={next => onHost(next || undefined)}
    options={[{value: '', label: 'All hosts', Icon: Layers}, ...hosts.map(name => ({value: name, label: name, Icon: Plug2}))]}/>;
}

/** One toolbar button with a single choice (the host menu; the Issues screen's tracker menu, #1331). */
export function ListOptionMenu<Value extends string>({label, groupLabel, value, triggerLabel, options, onChange}: {
  label: string; groupLabel: string; value: Value; triggerLabel: string; options: ReadonlyArray<PullRequestFilterOption<Value>>; onChange: (value: Value) => void;
}) {
  return <MenuShell label={label} trigger={<><Plug2 size={15} aria-hidden="true"/><span>{triggerLabel}</span></>}>
    <RadioGroup label={groupLabel} value={value} onChange={onChange} options={options}/>
  </MenuShell>;
}

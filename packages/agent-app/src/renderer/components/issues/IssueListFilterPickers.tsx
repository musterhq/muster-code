/**
 * #1331 Issues screen: every list filter behind one Filters button (State, Involvement, Folder, Labels, Assignee), and the
 * Sort and tracker choices. Built on the Pull requests screen's menus; labels and people are searched on the host.
 *
 * Portions derived from T3 Code (apps/web/src/components/issue/IssueListFilterPickers.tsx and IssuesPage.tsx at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import React from 'react';
import {Menu} from '@base-ui/react/menu';
import {AtSign, CalendarArrowDown, CircleCheck, CircleDot, Clock, FolderGit2, Layers, ListFilter, PenLine, Plug2, Tag, UserCheck, UserRound, Users} from 'lucide-react';
import type {IssueInvolvement, IssueListSort, IssueListState, IssueTracker} from '../../../shared/domains/github-protocol';
import {
  AuthorChoices, LabelChoices, ListOptionMenu, ListSortMenu, MenuShell, PullRequestFilterRadioSubmenu, Submenu,
  type PullRequestFilterOption, type PullRequestFolderOption,
} from '../pulls/PullRequestListFilters';
import type {PullRequestAuthorFacet, PullRequestLabelFacet} from '../pulls/pullRequestList.logic';
import {TRACKER_NAMES} from './issueList.logic';

export const ISSUE_STATE_TABS: ReadonlyArray<PullRequestFilterOption<IssueListState>> = [
  {value: 'open', label: 'Open', Icon: CircleDot},
  {value: 'closed', label: 'Closed', Icon: CircleCheck},
  {value: 'all', label: 'All', Icon: Layers},
];
export const ISSUE_INVOLVEMENT_TABS: ReadonlyArray<PullRequestFilterOption<IssueInvolvement>> = [
  {value: 'all', label: 'Everyone', Icon: Users},
  {value: 'assigned', label: 'Assigned to me', Icon: UserCheck},
  {value: 'authored', label: 'Opened by me', Icon: PenLine},
  {value: 'mentioned', label: 'Mentioning me', Icon: AtSign},
];
export const ISSUE_SORT_OPTIONS: ReadonlyArray<PullRequestFilterOption<IssueListSort>> = [
  {value: 'updated', label: 'Recently updated', Icon: Clock},
  {value: 'created', label: 'Newest', Icon: CalendarArrowDown},
];
const ALL = 'all';

export function IssueSortMenu({value, onChange}: {value: IssueListSort; onChange: (sort: IssueListSort) => void}) {
  return <ListSortMenu label="Sort issues" value={value} options={ISSUE_SORT_OPTIONS} onChange={onChange}/>;
}

export function IssueFiltersMenu({state, onState, involvement, onInvolvement, labels, onLabels, assignee, onAssignee, labelOptions, assigneeOptions, folderIds, folders, folderId, onFolder}: {
  state: IssueListState;
  onState: (state: IssueListState) => void;
  involvement: IssueInvolvement;
  onInvolvement: (involvement: IssueInvolvement) => void;
  labels: ReadonlyArray<string>;
  onLabels: (labels: ReadonlyArray<string>) => void;
  assignee: string | undefined;
  onAssignee: (assignee: string | undefined) => void;
  labelOptions: ReadonlyArray<PullRequestLabelFacet>;
  assigneeOptions: ReadonlyArray<PullRequestAuthorFacet>;
  /** The folders the pickers ask the host about. */
  folderIds: readonly string[];
  folders: ReadonlyArray<PullRequestFolderOption>;
  folderId: string | undefined;
  onFolder: (folderId: string | undefined) => void;
}) {
  const count = [state !== 'open', involvement !== 'all', folderId, assignee, ...labels].filter(Boolean).length;
  const folderOptions: ReadonlyArray<PullRequestFilterOption<string>> = [{value: ALL, label: 'All folders', Icon: Layers}, ...folders.map(folder => ({value: folder.id, label: folder.name, Icon: FolderGit2}))];
  return <MenuShell label="Filters" trigger={<><ListFilter size={15} aria-hidden="true"/><span>Filters</span>{count > 0 ? <span className="pulls-count-pill">{count}</span> : null}</>}>
    <PullRequestFilterRadioSubmenu label="State" value={state} options={ISSUE_STATE_TABS} onChange={onState}/>
    <PullRequestFilterRadioSubmenu label="Involvement" value={involvement} options={ISSUE_INVOLVEMENT_TABS} onChange={onInvolvement}/>
    {folders.length > 1 || folderId ? <PullRequestFilterRadioSubmenu label="Folders" value={folderId ?? ALL} options={folderOptions} onChange={next => onFolder(next === ALL ? undefined : next)}/> : null}
    <Menu.Separator/>
    <Menu.FilterProvider filter={null}>
      <Submenu trigger={<><Tag size={14} aria-hidden="true"/><span className="pulls-menu-text">Labels</span><span className="pulls-menu-aside">{labels.length === 0 ? 'Any' : `${labels.length} selected`}</span></>}>
        <LabelChoices value={labels} options={labelOptions} folderIds={folderIds} onChange={next => onLabels(next.slice(0, 20))}/>
      </Submenu>
    </Menu.FilterProvider>
    <Menu.FilterProvider filter={null}>
      <Submenu trigger={<><UserRound size={14} aria-hidden="true"/><span className="pulls-menu-text">Assignee</span><span className="pulls-menu-aside">{assignee ?? 'Anyone'}</span></>}>
        <AuthorChoices value={assignee} options={assigneeOptions} folderIds={folderIds} onChange={onAssignee}
          searchLabel="Search people" emptyLabel="Nobody matches that." errorLabel="The people could not be read."/>
      </Submenu>
    </Menu.FilterProvider>
  </MenuShell>;
}

/** Every tracker the folders are on, or one; a tracker issues are not read from is listed as Unavailable. */
export function IssueTrackerMenu({host, trackers, onHost}: {host: string | undefined; trackers: ReadonlyArray<IssueTracker>; onHost: (host: string | undefined) => void}) {
  const hosts = new Map<string, IssueTracker>();
  for (const tracker of trackers) { const held = hosts.get(tracker.host); if (!held || (!held.configured && tracker.configured)) hosts.set(tracker.host, tracker); }
  const options: PullRequestFilterOption<string>[] = [
    {value: '', label: 'All', Icon: Plug2},
    // A remembered host no folder is on any more stays listed, so the filter can be taken off.
    ...(host !== undefined && !hosts.has(host) ? [{value: host, label: host, Icon: Plug2}] : []),
    ...[...hosts.values()].sort((a, b) => a.host.localeCompare(b.host)).map(tracker => ({
      value: tracker.host, label: `${TRACKER_NAMES[tracker.tracker]} (${tracker.host})`, Icon: Plug2,
      ...(tracker.configured ? {} : {unavailable: tracker.detail ?? 'Unavailable'}),
    })),
  ];
  return <ListOptionMenu label="Filter by tracker" groupLabel="Tracker" value={host ?? ''} triggerLabel={host ?? 'All'} options={options} onChange={next => onHost(next || undefined)}/>;
}

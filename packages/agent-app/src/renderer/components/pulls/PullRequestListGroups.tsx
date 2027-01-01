/**
 * #1331 Pull requests screen: the grouped list (Authored, Review requested, Others; or the one group the involvement
 * names) with a count per group. Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md).
 */
import React, {useDeferredValue} from 'react';
import {Bell, Eye, Layers, PenLine, Users, type LucideIcon} from 'lucide-react';
import type {PullRequestRow as Row} from '../../../shared/domains/github-protocol';
import {MATCHED_ELSEWHERE_SCORE, pullRequestEntryKey, scorePullRequestMatch, type PullRequestGroup} from './pullRequestList.logic';
import {PullRequestRow, type PullRequestRowWatch} from './PullRequestRow';

const GROUP_ICONS: Record<string, LucideIcon> = {authored: PenLine, reviewRequested: Eye, others: Users, watching: Bell};
/** Every row mounts its controls; painting a first screenful before the rest keeps opening the screen quick. */
const FIRST_PAINT_ROWS = 24;

function firstPaintGroups<Group extends {entries: ReadonlyArray<unknown>}>(groups: ReadonlyArray<Group>): ReadonlyArray<Group> {
  let left = FIRST_PAINT_ROWS;
  return groups.flatMap(group => {
    const entries = group.entries.slice(0, left);
    left -= entries.length;
    return entries.length === 0 ? [] : [{...group, entries}];
  });
}

function PullRequestGroupHeader({group, count}: {group: {key: string; label: string}; count: number}) {
  const Icon = GROUP_ICONS[group.key] ?? Layers;
  return <div className="pulls-group-head">
    <Icon size={14} aria-hidden="true"/>
    <h2>{group.label}</h2>
    <span className="pulls-group-count">{count}</span>
    <span className="pulls-group-rule" aria-hidden="true"/>
  </div>;
}

export function PullRequestListGroups({groups, query, selected, showRepository, watchOf, onSelect, onIntent}: {
  groups: ReadonlyArray<PullRequestGroup>;
  query: string;
  selected: string | null;
  showRepository: boolean;
  watchOf?: (entry: Row) => PullRequestRowWatch | undefined;
  onSelect: (entry: Row) => void;
  onIntent: (entry: Row | null) => void;
}) {
  const shownGroups = useDeferredValue(groups, firstPaintGroups(groups));
  const counts = new Map(groups.map(group => [group.key, group.entries.length]));
  return <div className="pulls-groups">
    {shownGroups.map(group => <section key={group.key} className="pulls-group" aria-label={`${group.label}, ${counts.get(group.key) ?? group.entries.length}`}>
      <PullRequestGroupHeader group={group} count={counts.get(group.key) ?? group.entries.length}/>
      {group.entries.map(entry => {
        const key = pullRequestEntryKey(entry);
        return <PullRequestRow key={key} entry={entry} showRepository={showRepository}
          matchedElsewhere={query.length > 0 && scorePullRequestMatch(entry, query) <= MATCHED_ELSEWHERE_SCORE}
          selected={selected === key} watch={watchOf?.(entry)} onSelect={onSelect} onIntent={onIntent}/>;
      })}
    </section>)}
  </div>;
}

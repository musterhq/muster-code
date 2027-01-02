/**
 * #1331 Issues screen: the issue panel while its detail loads, showing what the list row already knows (state, number,
 * repository, title, author, labels, assignees) above pulsing placeholders for the description and activity.
 *
 * Portions derived from T3 Code (apps/web/src/components/issue/IssueDetailGhost.tsx at 62a7f1bc), Copyright (c) 2026
 * T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import React from 'react';
import {ExternalLink} from 'lucide-react';
import type {IssueRow} from '../../../shared/domains/github-protocol';
import {agoLabel} from '../../relativeTime';
import {openBrowserTab} from '../../store';
import {PullRequestLabelChip} from '../pulls/pullRequestPresentation';
import {IssueActor} from './IssueParts';
import {IssueStateGlyph} from './issuePresentation';

const Bar = ({width, height}: {width: string; height?: number}) => <span className="pulls-ghost-bar" style={{width, ...(height ? {height} : {})}}/>;

export function IssueDetailGhost({seed}: {seed: IssueRow | null}) {
  return <div role="status" aria-label="Loading issue" className={`issue-ghost${seed ? '' : ' is-pulsing'}`}>
    {seed ? <>
      <div className="issue-ghost-head">
        <IssueStateGlyph state={seed.state}/>
        <span className="issue-ghost-key">#{seed.number}</span>
        <span className="issue-ghost-scope">{seed.repository}</span>
        <button type="button" className="icon-button" aria-label="Open on GitHub" title="Open on GitHub" onClick={() => openBrowserTab(seed.url)}><ExternalLink size={14}/></button>
      </div>
      <h2 className="issue-title" dir="auto">{seed.title}</h2>
      <p className="issue-meta">
        {seed.author && <IssueActor actor={seed.author}/>}
        {seed.createdAt && <span>opened {agoLabel(seed.createdAt)}</span>}
        {seed.closedAt && <span>closed {agoLabel(seed.closedAt)}</span>}
      </p>
      <div className="issue-ghost-row"><span>Labels</span>{seed.labels.length === 0 ? <span>none</span> : seed.labels.map(label => <PullRequestLabelChip key={label.name} label={label}/>)}</div>
      <div className="issue-ghost-row"><span>Assignees</span>{seed.assignees.length === 0 ? <span>none</span> : seed.assignees.map(actor => <IssueActor key={actor.login} actor={actor}/>)}</div>
    </> : <>
      <div className="issue-ghost-head"><Bar width="16px" height={16}/><Bar width="48px"/><Bar width="128px"/></div>
      <Bar width="75%" height={20}/>
      <Bar width="192px"/>
      <Bar width="128px"/>
    </>}
    <div className={`issue-ghost-body${seed ? ' is-pulsing' : ''}`}>
      <div className="issue-ghost-card"><Bar width="80px"/><Bar width="100%"/><Bar width="83%"/><Bar width="66%"/><Bar width="75%"/></div>
      <Bar width="64px"/>
      {[0, 1].map(row => <div key={row} className="issue-ghost-comment"><Bar width="20px" height={20}/><span className="issue-ghost-lines"><Bar width="33%"/><Bar width="100%"/><Bar width="75%"/></span></div>)}
    </div>
  </div>;
}

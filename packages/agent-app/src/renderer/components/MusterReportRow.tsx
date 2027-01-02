/** #1371: a message Muster itself sent the chat (the result of background work it waited on, or a sub-agent's question or
 *  approval). It reads as a note from Muster on the left, with its markdown, never as the user's own bubble. */
import React,{useMemo} from 'react';
import {Info} from 'lucide-react';
import type {TimelineItem} from '../../shared/protocol';
import {musterReport} from '../../shared/domains/waits-protocol';
import {MessageBody} from './MessageBody';
import './muster-report.css';

export function MusterReportRow({item}:{item:TimelineItem}):React.ReactElement {
  const {title,body}=useMemo(()=>musterReport(item.text),[item.text]);
  return <div className="muster-report" role="note" data-testid="muster-report">
    <div className="timeline-notice muster-report-head"><Info size={12} aria-hidden="true"/><span>Muster · {title}</span></div>
    {body&&<div className="msg msg-assistant muster-report-body"><MessageBody text={body} chatId={item.chatId} itemId={item.id}/></div>}
  </div>;
}

import React from 'react';
import {CalendarClock,ChevronRight,GitPullRequest,Mail,MessageSquare} from 'lucide-react';
import {Collapsible} from '@base-ui/react/collapsible';
import type {TimelineItem} from '../../shared/protocol';
import {useDisclosure} from './useDisclosure';
import {MessageBody} from './MessageBody';
import {WorkEntryIcon} from './WorkGlyph';
import {wakeIconName,type WakeEvent,type WakeIconName} from './wakeEvent';

const EXTRA={'pull-request':GitPullRequest,mail:Mail,'calendar-clock':CalendarClock,'message-square':MessageSquare} as const;
function WakeGlyph({name}:{name:WakeIconName}) {
  const Icon=name in EXTRA?EXTRA[name as keyof typeof EXTRA]:undefined;
  return <span className="work-glyph" aria-hidden="true" data-icon={name}>{Icon?<Icon size={16} strokeWidth={2} aria-hidden="true"/>:<WorkEntryIcon name={name as Exclude<WakeIconName,keyof typeof EXTRA>}/>}</span>;
}

/** #1354: an event that woke the chat: glyph and one line, left-aligned; the report, rendered, behind the chevron. */
export function WakeEventRow({item,event}:{item:TimelineItem;event:WakeEvent}) {
  const [open,setOpen]=useDisclosure('wake:'+item.id);
  return <Collapsible.Root open={open} onOpenChange={setOpen} className="wake-event" data-testid="wake-event" data-kind={event.kind}>
    <Collapsible.Trigger className="wake-event-head" title={open?'Hide the report':'Show the report'}>
      <WakeGlyph name={wakeIconName(event.kind,event.failed)}/>
      <span className="wake-event-summary">{event.summary}</span>
      <ChevronRight className="tool-chevron" size={14} aria-hidden="true"/>
    </Collapsible.Trigger>
    <Collapsible.Panel className="activity-disclosure"><div className="wake-event-body"><MessageBody text={event.report} chatId={item.chatId}/></div></Collapsible.Panel>
  </Collapsible.Root>;
}

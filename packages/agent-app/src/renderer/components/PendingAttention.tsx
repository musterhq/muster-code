import {useRef,useState} from 'react';
import {Popover} from '@base-ui/react/popover';
import {ArrowUpRight, BellDot} from 'lucide-react';
import {attentionLabel,type AttentionRequest,type PendingAttentionSummary} from '../../shared/attention-protocol';
import {selectChat} from '../store';
import {closeNewChat} from '../newChatDraft';
import {useStoreSelector} from '../useStore';
import {setTerminalDock} from '../processSummary';
import './pending-attention.css';

/** Opens what a Needs-you request points at: the pending card in its chat, or (#1243) the chat with its terminal panel open. */
export function openAttention(chatId:string, request?:Pick<AttentionRequest,'itemId'|'sourceLabel'>):Promise<void> {
  closeNewChat();
  if (request?.sourceLabel==='Terminal') { setTerminalDock({open:true}); return selectChat(chatId); }
  return selectChat(chatId,request?.itemId);
}

export function PendingAttentionList({attention, onOpenTask}: {attention?: PendingAttentionSummary; onOpenTask(chatId:string,itemId:string,request:AttentionRequest):void}) {
  if (!attention?.totalRequests) return null;
  return <section className="pending-attention" aria-label="Tasks needing input">
    <div className="pending-attention__heading"><BellDot size={14} aria-hidden="true"/><strong>Needs you</strong><span role="status" aria-live="polite" aria-atomic="true">{attention.totalRequests} pending</span></div>
    <p>Open a task to review and answer.</p>
    <ul>{attention.chats.map(chat => chat.requests.map((request,index) => {
      const label = chat.requests.length>1 ? `${attentionLabel(request)} · ${index+1} of ${chat.requests.length}` : attentionLabel(request);
      return <li key={request.itemId}><button type="button" onClick={() => onOpenTask(chat.chatId,request.itemId,request)} aria-label={`Open task ${chat.chatTitle}: ${label}`}>
        <span className="pending-attention__task"><strong title={chat.chatTitle}>{chat.chatTitle}</strong><span>{label}</span></span><ArrowUpRight size={14} aria-hidden="true"/>
      </button></li>;
    }))}</ul>
  </section>;
}

/** Escape returns to the bell. A selection hands focus to the destination row. */
export function PendingAttentionControl({attention, onOpenTask}: {attention?:PendingAttentionSummary; onOpenTask(chatId:string,itemId:string,request:AttentionRequest):void}) {
  const [open,setOpen] = useState(false);
  const navigating=useRef(false);
  if (!attention?.totalRequests) return null;
  return <Popover.Root open={open} onOpenChange={next=>{if(next)navigating.current=false;setOpen(next);}}>
    <Popover.Trigger className="pending-attention-trigger" aria-label={attention.totalRequests===1?'1 request needs input':`${attention.totalRequests} requests need input`} title="Tasks needing input"><BellDot size={16} aria-hidden="true"/><span>{attention.totalRequests}</span></Popover.Trigger>
    <Popover.Portal><Popover.Positioner side="bottom" align="end" sideOffset={8} className="pending-attention-positioner">
      <Popover.Popup className="pending-attention-popup" data-native-preview-overlay finalFocus={()=>!navigating.current}>
        <Popover.Title className="pending-attention-popup__title">Tasks needing input</Popover.Title>
        <PendingAttentionList attention={attention} onOpenTask={(chatId,itemId,request) => {navigating.current=true; setOpen(false); onOpenTask(chatId,itemId,request);}}/>
      </Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>;
}
export function PendingAttention() {
  const attention = useStoreSelector(state => state.snapshot?.attention);
  // Unmount the control on zero, so a later request cannot reopen an old popup.
  return attention?.totalRequests ? <PendingAttentionControl attention={attention} onOpenTask={(chatId,_itemId,request) => { void openAttention(chatId,request); }}/> : null;
}

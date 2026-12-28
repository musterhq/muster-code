import React, {useLayoutEffect, useRef, useState} from 'react';
import {Archive, ArchiveRestore, BellRing, Clock, Copy, Ellipsis, FileText, Hash, Link2, Mail, MailOpen, MessageCircle, Pencil, Pin, PinOff, SquarePen} from 'lucide-react';
import {Menu} from '../renderer/components/AppMenu';
import {imeComposing} from '../renderer/ime';
import {workLabel} from './preferences';
import '../renderer/components/sidebar-disclosure.css';
import './WorkChatMenu.css';

type Action = () => void | Promise<void>;
type Props = {
  title: string;
  active?: boolean;
  disabled?: boolean;
  archived?: boolean;
  pinned?: boolean;
  unread?: boolean;
  snoozed?: boolean;
  labels?: Record<string,string>;
  onOpen: Action;
  onNewChat?: Action;
  onPin?: Action;
  onArchive?: Action;
  onCopyTitle?: Action;
  onCopyLink?: Action;
  onCopyId?: Action;
  onCopyMarkdown?: Action;
  onToggleUnread?: Action;
  onSnooze?: Action;
  onRename?: (title: string) => void | Promise<void>;
};

// The parent binds callbacks to a verified chat ID. Titles are display text only.
export function WorkChatMenu(props: Props) {
  const {title, active, archived, pinned, onRename, onPin, onArchive, onCopyTitle, onCopyLink, onNewChat} = props;
  const {unread, snoozed, onCopyId, onCopyMarkdown, onToggleUnread, onSnooze} = props;
  const [open, setOpen] = useState(false);
  const [point, setPoint] = useState<DOMRect>();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const row = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const disabled = props.disabled || busy;
  const editing = draft !== undefined && !!onRename;
  useLayoutEffect(() => {
    if (editing) { input.current?.focus(); input.current?.select(); }
  }, [editing]);
  function context(x: number, y: number) {
    if (disabled || editing) return;
    setPoint(new DOMRect(x, y, 0, 0));
    setOpen(true);
  }
  function rename() {
    if (!onRename || disabled) return;
    setError('');
    setDraft(title);
  }
  function finish() {
    setDraft(undefined);
    setError('');
    requestAnimationFrame(() => row.current?.focus());
  }
  async function perform(action: Action, message = 'Couldn’t complete that action. Try again.') {
    if (disabled || pending.current) return;
    pending.current = true;
    setError('');
    setBusy(true);
    try { await action(); }
    catch {
      setError(message);
      requestAnimationFrame(() => input.current?.focus());
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function save() {
    if (!onRename || !editing || pending.current) return;
    const next = draft.trim();
    if (!next) { setError('Enter a chat title.'); input.current?.focus(); return; }
    if (next === title) { finish(); return; }
    void perform(async () => { await onRename(next); finish(); }, 'The title was not saved. Try again.');
  }
  return <>
    <div className="work-chat-row" onContextMenu={event => {
      if (editing) return;
      event.preventDefault();
      context(event.clientX, event.clientY);
    }}>
      {editing ? <input ref={input} className="work-title-edit" aria-label="Chat title" aria-invalid={!!error}
        value={draft} maxLength={140} disabled={disabled} onChange={event => setDraft(event.target.value)}
        onBlur={save} onKeyDown={event => {
          event.stopPropagation();
          if (imeComposing(event)) return;
          if (event.key === 'Enter') { event.preventDefault(); save(); }
          if (event.key === 'Escape') { event.preventDefault(); finish(); }
        }}/> : <>
        <button type="button" className="work-chat-open" ref={row} data-unread={unread || undefined} title={title} aria-label={title} aria-current={!!active}
          disabled={disabled} onClick={() => void perform(props.onOpen)}
          onKeyDown={event => {
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              context(box.left, box.bottom);
            } else if (event.key === 'F2' && onRename) {
              event.preventDefault();
              rename();
            }
          }}>
          {snoozed ? <Clock aria-hidden/> : unread ? <i className="work-unread" aria-hidden/> : <MessageCircle aria-hidden/>}
          <span dir="auto">{title}</span>
        </button>
        <Menu.Root modal={false} disabled={disabled} open={open && !disabled}
          onOpenChange={next => { if (next) setPoint(undefined); setOpen(next); }}>
          <Menu.Trigger ref={more} disabled={disabled} className="work-chat-more" aria-label={'More actions for ' + title}>
            <Ellipsis aria-hidden/>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className="chat-menu-positioner work-menu-layer" side="bottom"
              align={point ? 'start' : 'end'} sideOffset={point ? 0 : 4} collisionPadding={8}
              anchor={point ? {getBoundingClientRect: () => point} : undefined}>
              <Menu.Popup className="ui-menu chat-menu work-chat-menu" aria-label={'Actions for ' + title}
                finalFocus={point ? row : more} onKeyDown={event => {
                  if (event.key === 'Escape') event.stopPropagation();
                }}>
                <Menu.Item onClick={() => void perform(props.onOpen)}><MessageCircle/>Open</Menu.Item>
                {onRename && <Menu.Item onClick={rename}><Pencil/>Rename…</Menu.Item>}
                {onPin && <Menu.Item onClick={() => void perform(onPin)}>{pinned ? <PinOff/> : <Pin/>}{pinned ? 'Unpin' : 'Pin'}</Menu.Item>}
                {onToggleUnread && <Menu.Item onClick={() => void perform(onToggleUnread)}>
                  {unread ? <MailOpen/> : <Mail/>}{unread ? 'Mark as read' : 'Mark as unread'}
                </Menu.Item>}
                {onSnooze && <Menu.Item onClick={() => void perform(onSnooze)}>
                  {snoozed ? <BellRing/> : <Clock/>}{snoozed ? 'Wake now' : 'Snooze until new activity'}
                </Menu.Item>}
                {onArchive && <Menu.Item onClick={() => void perform(onArchive, archived ? 'Couldn’t unarchive this chat. Try again.' : 'Couldn’t archive this chat. Try again.')}>
                  {archived ? <ArchiveRestore/> : <Archive/>}{archived ? 'Unarchive' : 'Archive'}
                </Menu.Item>}
                {(onCopyTitle || onCopyLink || onCopyId || onCopyMarkdown || onNewChat) && <Menu.Separator className="chat-menu-separator"/>}
                {onCopyTitle && <Menu.Item onClick={() => void perform(onCopyTitle, 'Couldn’t copy the title. Try again.')}><Copy/>Copy title</Menu.Item>}
                {onCopyLink && <Menu.Item onClick={() => void perform(onCopyLink, 'Couldn’t copy the chat link. Try again.')}><Link2/>Copy chat link</Menu.Item>}
                {onCopyId && <Menu.Item onClick={() => void perform(onCopyId, 'Couldn’t copy the chat ID. Try again.')}><Hash/>Copy chat ID</Menu.Item>}
                {onCopyMarkdown && <Menu.Item onClick={() => void perform(onCopyMarkdown, 'Couldn’t copy visible messages. Try again.')}><FileText/>Copy visible messages as Markdown</Menu.Item>}
                {onNewChat && <Menu.Item onClick={() => void perform(onNewChat)}><SquarePen/>{workLabel(props.labels,'new_chat','New chat')}</Menu.Item>}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </>}
    </div>
    {error && <p className="work-chat-error" role="alert">{error}</p>}
  </>;
}

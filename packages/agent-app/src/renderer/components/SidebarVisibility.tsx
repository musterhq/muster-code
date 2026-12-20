import {Eye, EyeOff} from 'lucide-react';
import React, {useEffect, useRef, useState} from 'react';
import {SECTIONS, SECTION_LABEL, allShown, hiddenCount, setAll, setSection, type SidebarVisibility} from '../sidebarVisibility';
import './sidebar-visibility.css';

/** A compact header control: one switch per section plus Hide all / Show all. Escape and outside clicks close it and return focus to the trigger. */
export function SidebarVisibilityControl({visibility, onChange}: {visibility: SidebarVisibility; onChange(next: SidebarVisibility): void}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    ref.current?.querySelector<HTMLElement>('[role="switch"]')?.focus();
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const hidden = hiddenCount(visibility), everything = allShown(visibility);
  const label = hidden ? `Sidebar sections (${hidden} hidden)` : 'Sidebar sections';
  return <div ref={ref} className="sidebar-visibility" onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button ref={trigger} type="button" className="icon-button" aria-label={label} title={label} aria-haspopup="true" aria-expanded={open} aria-pressed={hidden > 0} onClick={() => setOpen(!open)}>
      {hidden ? <EyeOff aria-hidden="true"/> : <Eye aria-hidden="true"/>}
    </button>
    {open && <div className="ui-menu sidebar-visibility-menu" role="group" aria-label="Show in sidebar">
      {SECTIONS.map(id => <button type="button" key={id} role="switch" data-section={id} aria-checked={visibility[id]} onClick={() => onChange(setSection(visibility, id, !visibility[id]))}>
        <span>{SECTION_LABEL[id]}</span><span className="sidebar-visibility-track" aria-hidden="true"/>
      </button>)}
      <button type="button" className="sidebar-visibility-all" data-action={everything ? 'hide-all' : 'show-all'} onClick={() => onChange(setAll(!everything))}>{everything ? 'Hide all' : 'Show all'}</button>
    </div>}
  </div>;
}

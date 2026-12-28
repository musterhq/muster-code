import React from 'react';
import {Building2, Check, ChevronDown} from 'lucide-react';
import {Menu, MenuPopup} from '../renderer/components/AppMenu';
import type {Space} from '../main/enterprise/session';
import './WorkspacePicker.css';

type Props = {
  label?:string;
  spaces: Space[];
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
};

export function WorkspacePicker({label,spaces, value, disabled, onChange}: Props) {
  const current = spaces.find(space => space.id === value);
  function choose(id: string) {
    if (!disabled && id !== value && spaces.some(space => space.id === id)) onChange(id);
  }
  return (
    <Menu.Root disabled={disabled} modal={false}>
      <Menu.Trigger className="workspace-trigger" value={current?.id ?? ''} disabled={disabled} title={current?.name}
        aria-label={current ? (label||'Workspace') + ', ' + current.name : 'Choose workspace'}>
        <Building2 aria-hidden />
        <span>{current?.name ?? 'Choose workspace'}</span>
        <ChevronDown aria-hidden />
      </Menu.Trigger>
      <MenuPopup positionerClassName="workspace-positioner" className="workspace-menu" aria-label="Workspaces"
        onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}>
        <Menu.RadioGroup value={value} onValueChange={choose}>
          {spaces.map(space => (
            <Menu.RadioItem key={space.id} value={space.id} closeOnClick>
              <span>{space.name}</span>
              {space.id === value && <Check aria-hidden size={15} />}
            </Menu.RadioItem>
          ))}
        </Menu.RadioGroup>
      </MenuPopup>
    </Menu.Root>
  );
}

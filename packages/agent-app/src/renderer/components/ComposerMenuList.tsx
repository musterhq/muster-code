import React, { useEffect, useRef } from 'react';

/** One row of the +, / and @ popovers (Codex layout: icon, label, inline muted description, badge). */
export interface MenuRow { key: string; section: string; label: string; description?: string; icon: React.ReactNode; badge?: string; mono?: boolean; disabled?: boolean; checked?: boolean; score: number; run(): void }

export const nextRow = (rows: MenuRow[], from: number, direction: 1 | -1): number => {
  for (let step = 1; step <= rows.length; step++) {
    const index = (from + direction * step + rows.length * 2) % rows.length;
    if (!rows[index].disabled) return index;
  }
  return -1;
};
export const firstRow = (rows: MenuRow[]): number => rows.findIndex(row => !row.disabled);

/** Section headers and rows; the highlight follows the mouse and the keyboard alike. */
export function ComposerMenuList({ id, label, rows, active, empty, note, onActive }: { id: string; label: string; rows: MenuRow[]; active: number; empty?: string; note?: string; onActive(index: number): void }): React.ReactElement {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' }); }, [active]);
  let section = '';
  return <div ref={list} id={id} className="composer-menu-list" role="listbox" aria-label={label}>
    {rows.map((row, index) => {
      const heading = row.section !== section ? (section = row.section) : '';
      return <React.Fragment key={row.key}>
        {heading && <div className="composer-menu-section" role="presentation">{heading}</div>}
        <button type="button" id={`${id}-${index}`} data-index={index} data-testid="composer-row" role="option" className="composer-row" aria-selected={index === active} aria-checked={row.checked} disabled={row.disabled}
          title={row.description} tabIndex={-1} onMouseDown={event => event.preventDefault()} onMouseMove={() => { if (index !== active) onActive(index); }} onClick={() => row.run()}>
          <span className="composer-row-icon">{row.icon}</span>
          <span className={`composer-row-label${row.mono ? ' is-mono' : ''}`}>{row.label}</span>
          {row.description && <span className="composer-row-description">{row.description}</span>}
          {row.badge && <span className="composer-row-badge">{row.badge}</span>}
        </button>
      </React.Fragment>;
    })}
    {!rows.length && empty && <p className="composer-menu-note">{empty}</p>}
    {note && <p className="composer-menu-note">{note}</p>}
  </div>;
}

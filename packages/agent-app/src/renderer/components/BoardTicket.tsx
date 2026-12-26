import React from 'react';

/** A ticket in the dependency board. Each provider supplies its own status and permitted actions. */
export function BoardTicket({ state, code, title, owner, status, children }: {
  state: string;
  code: string;
  title: string;
  owner: string;
  status: React.ReactNode;
  children: React.ReactNode;
}) {
  return <li className="hw-ticket" data-state={state}>
    <details>
      <summary>
        <span className="hw-key">{code}</span>
        <span className="hw-title">{title}</span>
        {status}
        <span className="ws-faint hw-owner">{owner}</span>
      </summary>
      <div className="hw-detail">{children}</div>
    </details>
  </li>;
}

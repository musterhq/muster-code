import React from 'react';
import {ChartColumn} from 'lucide-react';
import {openHub} from '../hubStore';

/** Round 2: where the sidebar's Usage button goes until the Usage screen (built separately) replaces this route. */
export function UsagePlaceholder(): React.ReactElement {
  return <main className="usage-placeholder" aria-label="Usage" data-testid="usage-screen">
    <ChartColumn size={22} aria-hidden="true"/>
    <h1>Usage</h1>
    <p>Token use and cost across your chats and providers will show here.</p>
    <button type="button" className="secondary" onClick={() => openHub('ledger')}>Open the Ledger</button>
  </main>;
}

import React from 'react';
import { starters, type StarterSource } from '../shared/workspace-starters';

export function Starters({ space, use }: { space: StarterSource; use: (prompt: string) => void }) {
  const list = starters(space);
  if (!list.length) return null;
  return (
    <div className="starters" role="group" aria-label="Suggested prompts">
      {list.map((item) => (
        <button key={item.id} type="button" title={item.prompt} onClick={() => use(item.prompt)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

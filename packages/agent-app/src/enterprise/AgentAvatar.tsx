import React from 'react';
import { Compass, Leaf, Mountain, Sparkles, Sun, Zap } from 'lucide-react';

function Fox() {
  return (
    <svg viewBox="0 0 24 24">
      <path d="M4 11 3 3l6 4a11 11 0 0 1 6 0l6-4-1 8 1.5 4-7.5 5a3.6 3.6 0 0 1-4 0l-7.5-5z" />
      <path d="M3 14q5 0 8 5h2q3-5 8-5M8 12h.2M16 12h-.2" />
    </svg>
  );
}
function Owl() {
  return (
    <svg viewBox="0 0 24 24">
      <path d="M4 9 3 3l6 3a10 10 0 0 1 6 0l6-3-1 6v4a8 8 0 0 1-16 0z" />
      <circle cx="8.3" cy="11" r="2.4" />
      <circle cx="15.7" cy="11" r="2.4" />
      <path d="m11 15 1 1 1-1" />
    </svg>
  );
}
const icons = {
  spark: Sparkles,
  compass: Compass,
  leaf: Leaf,
  fox: Fox,
  owl: Owl,
  mountain: Mountain,
  sun: Sun,
  bolt: Zap,
};

export function AgentAvatar({ avatar }: { avatar: string }) {
  const variant = Object.hasOwn(icons, avatar) ? (avatar as keyof typeof icons) : 'spark';
  const Icon = icons[variant];
  return (
    <span className="agent-avatar" data-avatar={variant} aria-hidden="true">
      <Icon />
    </span>
  );
}

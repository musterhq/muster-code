import React from 'react';
import { isAgentAvatar } from '../shared/agent-avatars';

export function AgentAvatar({ avatar }: { avatar: string }) {
  const variant = isAgentAvatar(avatar) ? avatar : 'robot';
  return (
    <img
      className="agent-avatar"
      data-avatar={variant}
      alt=""
      draggable={false}
      src={'../renderer/avatars/' + variant + '.png'}
    />
  );
}

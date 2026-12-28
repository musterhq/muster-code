import React from 'react';
import {copyText} from '../clipboard';
import {MarkdownTableCore} from './MarkdownTableCore';

export function MarkdownTable(props: React.ComponentProps<'table'>) {
  return <MarkdownTableCore {...props} copyText={copyText}/>;
}

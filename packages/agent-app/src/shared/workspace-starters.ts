export type StarterSource = {
  agent: boolean;
  records?: boolean;
  record_types?: string[];
  documents?: boolean;
  drafts?: boolean;
  inbox?: boolean;
  projects?: boolean;
  orders?: boolean;
  drawings?: boolean;
  gmail?: boolean;
  drive?: boolean;
  github?: boolean;
  autodesk?: boolean;
};
export type Starter = { id: string; label: string; prompt: string };

const LIMIT = 4;
const RECORD_LIMIT = 3;

function clean(value: unknown) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

const features: Array<[keyof StarterSource, string, string]> = [
  ['drafts', 'Start a draft', 'Help me start a new draft.'],
  ['inbox', 'Check my inbox', 'Summarise what needs my attention in my inbox.'],
  ['projects', 'Plan my next step', 'What should I focus on next in my assigned project?'],
  ['documents', 'Find a document', 'Help me find a document I can access.'],
  ['orders', 'Review open orders', 'Which open orders need follow-up?'],
  ['drawings', 'Review a drawing', 'Help me review a drawing I can access.'],
  ['gmail', 'Search my mail', 'Search my connected mail for '],
  ['drive', 'Search my files', 'Search my connected files for '],
  ['github', 'Work on GitHub', 'Summarise recent activity in the connected GitHub repository.'],
  ['autodesk', 'Search design files', 'Search the connected design files for '],
];

export function starters(space: StarterSource): Starter[] {
  if (!space.agent) return [];
  const list: Starter[] = [];
  if (space.records)
    for (const type of [...new Set((space.record_types ?? []).map(clean).filter(Boolean))].slice(0, RECORD_LIMIT))
      list.push({
        id: 'records:' + type,
        label: 'Review ' + type,
        prompt: `Show me the ${type} records I can see that need attention.`,
      });
  for (const [key, label, prompt] of features) if (space[key] === true) list.push({ id: key, label, prompt });
  return list.slice(0, LIMIT);
}

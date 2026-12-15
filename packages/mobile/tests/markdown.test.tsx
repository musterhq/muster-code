import {act, fireEvent, render, screen} from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import {StyleSheet} from 'react-native';
import {Markdown} from '../src/components/Markdown';
import {setRenderProbe} from '../src/perf';

const mockProps: Array<Record<string, unknown>> = [];
jest.mock('react-native-enriched-markdown', () => {
  const real = require('react-native-enriched-markdown/jest');
  return {...real, EnrichedMarkdownText: (props: Record<string, unknown>) => { mockProps.push(props); return real.EnrichedMarkdownText(props); }};
});
jest.mock('expo-clipboard', () => ({setStringAsync: jest.fn(async () => true)}));
afterEach(() => { setRenderProbe(null); mockProps.length = 0; });

const reply = [
  '## How replay works', '', 'Consumers read with a group cursor; size is $s \\cdot k$.', '',
  '| Algorithm | p99 |', '|---|---|', '| Token bucket | 1.9 ms |', '', '- [x] Lua script', '- [ ] Per-key overrides', '',
  '```ts', 'const tokens = 10;', 'return tokens;', '```', '',
  '```mermaid', 'graph LR', '  A[API] --> B[XADD stream]', '```', '',
  '```vega-lite', '{"mark": "line"}', '```',
].join('\n');

// Spec: MUS-SPEC-23-21A (docs/spec/clauses/23-mobile.md#mus-spec-23-21a)
test('a reply renders prose as Markdown, code with line numbers and Copy, and diagrams as cards that open full screen', async () => {
  await render(<Markdown text={reply} />);
  const prose = mockProps.map(props => props.markdown as string).join('\n');
  expect(prose).toContain('## How replay works');
  expect(prose).toContain('| Token bucket | 1.9 ms |');
  expect(prose).toContain('- [ ] Per-key overrides');
  expect(prose).toContain('$s \\cdot k$');
  expect(prose).not.toContain('const tokens');
  expect(mockProps.every(props => props.flavor === 'github')).toBe(true);
  expect(screen.getByText('ts')).toBeTruthy();
  expect(screen.getByText('const tokens = 10;')).toBeTruthy();
  expect(screen.getByText('1')).toBeTruthy();
  expect(screen.getByText('2')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByRole('button', {name: 'Copy code'})); });
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('const tokens = 10;\nreturn tokens;');
  expect(screen.getByText('Copied')).toBeTruthy();
  expect(Haptics.impactAsync).toHaveBeenCalled();
  const diagram = screen.getByRole('button', {name: 'Diagram, open full screen'});
  const chart = screen.getByRole('button', {name: 'Chart, open full screen'});
  for (const card of [diagram, chart]) expect(StyleSheet.flatten(card.props.style).height).toBeGreaterThanOrEqual(160);
  await act(async () => { fireEvent.press(diagram); });
  expect(screen.getByTestId('rich-full-screen')).toBeTruthy();
  expect(screen.getAllByText(/A\[API\] --> B\[XADD stream\]/).length).toBeGreaterThan(0);
});

// Spec: MUS-SPEC-23-21B (docs/spec/clauses/23-mobile.md#mus-spec-23-21b)
test('while a reply streams only its last block re-renders, and an unclosed fence shows as code', async () => {
  const renders = new Map<string, number>();
  setRenderProbe((name, id) => { if (name === 'md-block') renders.set(id, (renders.get(id) ?? 0) + 1); });
  let text = 'Migration script is in place.\n\n```sql\nSELECT 1;';
  const view = await render(<Markdown text={text} />);
  expect(screen.getByText('SELECT 1;')).toBeTruthy();
  renders.clear();
  for (const line of ['SELECT 2;', 'SELECT 3;']) { text += `\n${line}`; await view.rerender(<Markdown text={text} />); }
  expect(screen.getByText('SELECT 3;')).toBeTruthy();
  expect(renders.get('0')).toBeUndefined();
  expect(renders.get('1')).toBe(2);
  text += '\n```\n\nNow writing the migration.';
  await view.rerender(<Markdown text={text} />);
  expect(screen.getByText('SELECT 3;')).toBeTruthy();
  expect(mockProps.at(-1)!.markdown).toBe('Now writing the migration.');
  expect(renders.get('0')).toBeUndefined();
});

// Spec: MUS-SPEC-23-991A (docs/spec/clauses/23-mobile.md#mus-spec-23-991a)
test('mobile bar comparisons render the actual data and open the full table after the fence closes',async()=>{
  const data=[{batch:'A',orders:3},{batch:'B',orders:5},{batch:'C',orders:2},{batch:'D',orders:0}];
  const body=JSON.stringify({type:'bar',title:'Dispatch totals',data,x:'batch',y:'orders'});
  const start='Check the manifest.\n\n```chart\n'+body;
  const view=await render(<Markdown text={start}/>);
  expect(screen.queryByTestId('bar-0')).toBeNull();
  await view.rerender(<Markdown text={start+'\n```\n\nBatch B leads.'}/>);
  expect(screen.queryByText(body)).toBeNull();
  for(const [i,row] of data.entries()){
    expect(screen.getByText(row.batch)).toBeTruthy();
    expect(screen.getByText(String(row.orders))).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId('bar-'+i).props.style).width).toBe(row.orders*20+'%');
  }
  await fireEvent.press(screen.getByLabelText('Chart, open full screen'));
  await fireEvent.press(screen.getByRole('tab',{name:'Table'}));
  expect(screen.getByText('batch')).toBeTruthy();expect(screen.getByText('orders')).toBeTruthy();
  await fireEvent.press(screen.getByRole('tab',{name:'Source'}));
  expect(screen.getByText(body)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Close'));
  expect(screen.queryByTestId('rich-full-screen')).toBeNull();
});

// Spec: MUS-SPEC-23-991B (docs/spec/clauses/23-mobile.md#mus-spec-23-991b)
test('mobile workflow shows both outcomes and the retry destination without changing unsupported sources',async()=>{
  const graph='flowchart LR\nA[Receive] --> B[Count orders] --> C{Verified?}\nC -->|Yes| D[Dispatch]\nC -->|No| E[Review]\nE --> B';
  const block=(text:string)=>'```mermaid\n'+text+'\n```';
  const view=await render(<Markdown text={block(graph)}/>);
  for(const text of ['Receive','Count orders','Verified?','Yes','Dispatch','No','Review','Return to Count orders'])expect(screen.getByText(text)).toBeTruthy();
  expect(screen.queryByText(graph)).toBeNull();
  const other='sequenceDiagram\nA->>B: Hello';
  await view.rerender(<Markdown text={block(other)}/>);
  expect(screen.getByText(other)).toBeTruthy();
  expect(screen.queryByText('Dispatch')).toBeNull();
});

// Spec: MUS-SPEC-23-991C (docs/spec/clauses/23-mobile.md#mus-spec-23-991c)
test('a mobile line chart respects uneven numeric intervals and keeps negative values available in its table',async()=>{
  const chart={type:'line',title:'Delta',x:'trial',y:'change',data:[{trial:5,change:4},{trial:1,change:-2},{trial:2,change:1}]};
  const reply=(data:object)=>'```chart\n'+JSON.stringify(data)+'\n```';
  const view=await render(<Markdown text={reply(chart)}/>);
  const points=screen.getAllByTestId(/^line-point-/).map(node=>node.props);
  expect(points.length).toBe(3);
  expect((points[1].cx-points[0].cx)/(points[2].cx-points[0].cx)).toBeCloseTo(.25);
  expect(points[0].cy).toBeGreaterThan(points[1].cy);
  await fireEvent.press(screen.getByLabelText('Chart, open full screen'));
  await fireEvent.press(screen.getByRole('tab',{name:'Table'}));
  expect(screen.getAllByText('-2').length).toBeGreaterThan(0);
  await fireEvent.press(screen.getByLabelText('Close'));
  const grouped={...chart,series:'team'};
  await view.rerender(<Markdown text={reply(grouped)}/>);
  expect(screen.queryByTestId('line-point-0')).toBeNull();
  expect(screen.getByText(JSON.stringify(grouped))).toBeTruthy();
});

import {Linking,Alert} from 'react-native';
import {palettes} from '../src/theme';
const releaseReview='- [PR #1033](https://github.com/musterhq/muster-code/pull/1033) connects hosted assistants.\n- **Pending:** `verify`\n\n|Check|Count|\n|---|---|\n|Passed|12|';

// Spec: MUS-SPEC-23-1039A (docs/spec/clauses/23-mobile.md#mus-spec-23-1039a)
test('native release review lists and tables follow the active text palette',async()=>{
 const theme=jest.spyOn(require('../src/theme'),'useTheme');
 try{
  for(const c of [palettes.dark,palettes.light]){
   theme.mockReturnValue(c);
   const view=await render(<Markdown text={releaseReview}/>);
   const style=mockProps.at(-1)?.markdownStyle;
   expect(style).toMatchObject({
     list:{color:c.text,bulletColor:c.muted,markerColor:c.muted},
     strong:{color:c.strong},code:{color:c.text,borderColor:c.border},
     taskList:{checkedTextColor:c.muted},
     table:{color:c.text,headerTextColor:c.strong,rowEvenBackgroundColor:c.background},
   });
   await view.unmount();
  }
 }finally{theme.mockRestore();}
});

// Spec: MUS-SPEC-23-1040A (docs/spec/clauses/23-mobile.md#mus-spec-23-1040a)
test('pressing an inline PR opens the exact GitHub URL and rejects unsafe protocols', async()=>{
 const open=jest.spyOn(Linking,'openURL').mockResolvedValue(undefined);
 const alert=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
 try{
   await render(<Markdown text={releaseReview}/>);
   await fireEvent.press(screen.getByRole('link',{name:'PR #1033'}));
   expect(open).toHaveBeenCalledWith('https://github.com/musterhq/muster-code/pull/1033');
   const press=mockProps.at(-1)!.onLinkPress as (event:{url:string})=>void;
   for(const url of ['javascript:void(0)','file:///data','https://user:password@example.org/','muster://pair?code=bad'])press({url});
   expect(open).toHaveBeenCalledTimes(1);
 }finally{open.mockRestore();alert.mockRestore();}
});
